import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { GENERIC_DRIVER_PREFIXES, isGenericDriverFolder } from "../iso-engine.mjs";

const folders = fs
  .readFileSync(new URL("./fixtures/win11-25h2-driverstore.txt", import.meta.url), "utf8")
  .split(/\r?\n/)
  .filter((l) => l && !l.startsWith("#"));

test("each generic driver prefix names a folder that exists in a real image", () => {
  const unmatched = GENERIC_DRIVER_PREFIXES.filter(
    (p) => !folders.some((f) => f.toLowerCase().startsWith(p))
  );
  assert.deepEqual(unmatched, []);
});

test("generic mode keeps the inbox wired Ethernet drivers", () => {
  const nics = [
    "net1ic64", // Intel 82574L (QEMU e1000e)
    "nete1g3e", // Intel PRO/1000 (QEMU e1000)
    "nete1e3e", // Intel PRO/1000 PCIe
    "net2ic68", // Intel 2.5G
    "rt640x64", // Realtek PCIe GbE
    "rtux64w10", // Realtek USB Ethernet
    "rtcx21x64", // Realtek PCIe GbE (NetAdapterCx)
    "rtucx21x64", // Realtek USB FE/1G/2.5G/5G
    "netrtl64", // Realtek 10/100
    "netax88179_178a", // ASIX USB 3.0 GbE
    "netax88772", // ASIX USB 2.0
    "e2xw10x64", // Killer E2xxx
    "net1yx64", // Intel 82567
    "b57nd60a", // Broadcom NetXtreme
    "netk57a", // Broadcom NetLink
    "netmyk64", // Marvell Yukon
    "netjme", // JMicron
    "netrndis", // USB RNDIS (phone tethering)
  ];
  for (const nic of nics) {
    const folder = folders.find((f) => f.toLowerCase().startsWith(`${nic}.inf_`));
    assert.ok(folder, `${nic} is in the fixture`);
    assert.ok(isGenericDriverFolder(folder), `${folder} is kept`);
  }
});

// Every Hyper-V guest device sits on the VMBus. A kept netvsc or storvsc
// driver without wvmbus never loads.
test("generic mode keeps the Hyper-V VMBus and the guest drivers on it", () => {
  const hyperv = [
    "wvmbus", "wvmbushid", "wvmbusvideo", "whyperkbd", "wnetvsc", "wstorvsc",
    "wstorflt", "wdmvsc", "wvmic", "wvmic_heartbeat", "wvmic_kvpexchange",
    "wvmic_shutdown", "wvmic_timesync", "wvmic_vss", "wvpci", "wgencounter",
  ];
  for (const inf of hyperv) {
    const folder = folders.find((f) => f.toLowerCase().startsWith(`${inf}.inf_`));
    assert.ok(folder, `${inf} is in the fixture`);
    assert.ok(isGenericDriverFolder(folder), `${folder} is kept`);
  }
});

test("generic mode keeps the SATA AHCI and battery drivers", () => {
  for (const inf of ["mshdc", "battery"]) {
    const folder = folders.find((f) => f.toLowerCase().startsWith(`${inf}.inf_`));
    assert.ok(isGenericDriverFolder(folder), `${folder} is kept`);
  }
});

test("generic mode still removes vendor Wi-Fi drivers", () => {
  const wifi = folders.filter((f) => /^netwtw\d+\.inf_/i.test(f));
  assert.ok(wifi.length > 0);
  assert.deepEqual(wifi.filter(isGenericDriverFolder), []);
});
