#![windows_subsystem = "windows"]

// Optional periodic working-set & standby-list trimmer for ultra-low-RAM Pico11 builds.
// Can be omitted at ISO build time (--ramtrim=false or toggling "Include RamTrim.exe" off).

use std::ffi::c_void;
use std::ptr::{null, null_mut};
use std::thread;
use std::time::Duration;

const SE_PRIVILEGE_ENABLED: u32 = 0x00000002;
const TOKEN_ADJUST_PRIVILEGES: u32 = 0x0020;
const TOKEN_QUERY: u32 = 0x0008;
const FILE_CACHE_MAX_HARD_ENABLE: u32 = 0x00000001;
const SYSTEM_MEMORY_LIST_INFORMATION: i32 = 80;
const MEMORY_EMPTY_WORKING_SETS: i32 = 2;
const MEMORY_FLUSH_MODIFIED_LIST: i32 = 3;
const MEMORY_PURGE_STANDBY_LIST: i32 = 4;
const PROCESS_SET_QUOTA: u32 = 0x0100;
const PROCESS_QUERY_INFORMATION: u32 = 0x0400;
const TH32CS_SNAPPROCESS: u32 = 0x00000002;
const INVALID_HANDLE_VALUE: isize = -1;

#[repr(C)]
struct Luid {
    low_part: u32,
    high_part: i32,
}

#[repr(C)]
struct LuidAndAttributes {
    luid: Luid,
    attributes: u32,
}

#[repr(C)]
struct TokenPrivileges {
    privilege_count: u32,
    privileges: LuidAndAttributes,
}

#[repr(C)]
struct ProcessEntry32W {
    dw_size: u32,
    cnt_usage: u32,
    th32_process_id: u32,
    th32_default_heap_id: usize,
    th32_module_id: u32,
    cnt_threads: u32,
    th32_parent_process_id: u32,
    pc_pri_class_base: i32,
    dw_flags: u32,
    sz_exe_file: [u16; 260],
}

#[link(name = "kernel32")]
extern "system" {
    fn GetCurrentProcess() -> isize;
    fn OpenProcess(dwDesiredAccess: u32, bInheritHandle: i32, dwProcessId: u32) -> isize;
    fn CloseHandle(hObject: isize) -> i32;
    fn CreateToolhelp32Snapshot(dwFlags: u32, th32ProcessID: u32) -> isize;
    fn Process32FirstW(hSnapshot: isize, lppe: *mut ProcessEntry32W) -> i32;
    fn Process32NextW(hSnapshot: isize, lppe: *mut ProcessEntry32W) -> i32;
    fn SetSystemFileCacheSize(
        MinimumFileCacheSize: usize,
        MaximumFileCacheSize: usize,
        Flags: u32,
    ) -> i32;
}

#[link(name = "advapi32")]
extern "system" {
    fn OpenProcessToken(
        ProcessHandle: isize,
        DesiredAccess: u32,
        TokenHandle: *mut isize,
    ) -> i32;
    fn LookupPrivilegeValueW(
        lpSystemName: *const u16,
        lpName: *const u16,
        lpLuid: *mut Luid,
    ) -> i32;
    fn AdjustTokenPrivileges(
        TokenHandle: isize,
        DisableAllPrivileges: i32,
        NewState: *const TokenPrivileges,
        BufferLength: u32,
        PreviousState: *mut c_void,
        ReturnLength: *mut u32,
    ) -> i32;
}

#[link(name = "psapi")]
extern "system" {
    fn EmptyWorkingSet(hProcess: isize) -> i32;
}

#[link(name = "ntdll")]
extern "system" {
    fn NtSetSystemInformation(
        SystemInformationClass: i32,
        SystemInformation: *mut i32,
        SystemInformationLength: u32,
    ) -> i32;
}

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn enable_privilege(name: &str) {
    unsafe {
        let mut token: isize = 0;
        if OpenProcessToken(
            GetCurrentProcess(),
            TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY,
            &mut token,
        ) == 0
        {
            return;
        }
        let mut luid = Luid {
            low_part: 0,
            high_part: 0,
        };
        let wide = to_wide(name);
        if LookupPrivilegeValueW(null(), wide.as_ptr(), &mut luid) != 0 {
            let tp = TokenPrivileges {
                privilege_count: 1,
                privileges: LuidAndAttributes {
                    luid,
                    attributes: SE_PRIVILEGE_ENABLED,
                },
            };
            AdjustTokenPrivileges(token, 0, &tp, 0, null_mut(), null_mut());
        }
        CloseHandle(token);
    }
}

fn trim_all() {
    unsafe {
        // Cap Windows System File Cache to 32 MB
        SetSystemFileCacheSize(4 * 1024 * 1024, 32 * 1024 * 1024, FILE_CACHE_MAX_HARD_ENABLE);

        // Trim kernel & user working sets
        let mut cmd = MEMORY_EMPTY_WORKING_SETS;
        NtSetSystemInformation(
            SYSTEM_MEMORY_LIST_INFORMATION,
            &mut cmd,
            std::mem::size_of::<i32>() as u32,
        );

        // Trim individual process working sets
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap != INVALID_HANDLE_VALUE && snap != 0 {
            let mut pe: ProcessEntry32W = std::mem::zeroed();
            pe.dw_size = std::mem::size_of::<ProcessEntry32W>() as u32;
            if Process32FirstW(snap, &mut pe) != 0 {
                loop {
                    if pe.th32_process_id > 4 {
                        let h = OpenProcess(
                            PROCESS_SET_QUOTA | PROCESS_QUERY_INFORMATION,
                            0,
                            pe.th32_process_id,
                        );
                        if h != 0 {
                            EmptyWorkingSet(h);
                            CloseHandle(h);
                        }
                    }
                    if Process32NextW(snap, &mut pe) == 0 {
                        break;
                    }
                }
            }
            CloseHandle(snap);
        }

        // Flush modified list & purge standby cache
        cmd = MEMORY_FLUSH_MODIFIED_LIST;
        NtSetSystemInformation(
            SYSTEM_MEMORY_LIST_INFORMATION,
            &mut cmd,
            std::mem::size_of::<i32>() as u32,
        );
        cmd = MEMORY_PURGE_STANDBY_LIST;
        NtSetSystemInformation(
            SYSTEM_MEMORY_LIST_INFORMATION,
            &mut cmd,
            std::mem::size_of::<i32>() as u32,
        );

        // Trim self too
        EmptyWorkingSet(GetCurrentProcess());
    }
}

fn main() {
    enable_privilege("SeDebugPrivilege");
    enable_privilege("SeIncreaseQuotaPrivilege");
    enable_privilege("SeProfileSingleProcessPrivilege");

    let once = std::env::args().any(|a| a == "--once");
    if once {
        trim_all();
        return;
    }

    // Wait briefly for shell to finish initializing, then trim periodically
    thread::sleep(Duration::from_secs(8));
    loop {
        trim_all();
        thread::sleep(Duration::from_secs(15));
    }
}
