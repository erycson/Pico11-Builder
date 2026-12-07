#![windows_subsystem = "windows"]

// Minimal no-operation stub used via Image File Execution Options (IFEO)
// to prevent SearchHost.exe and CrossDeviceResume.exe from launching in minimal Pico11 builds.
fn main() {}
