//! Board support for the virtual target: maps the firmware onto WebAssembly imports and exports.
//! A physical board would replace this crate with its CAN driver and a 1 ms timer interrupt.
#![cfg_attr(target_arch = "wasm32", no_std)]
#![cfg(target_arch = "wasm32")]

use bus::Frame;
use ecu::Ecu;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn can_tx(id: u32, lo: u32, hi: u32);
}

static mut ECU: Ecu = Ecu::new();

/// Sound because an instance is single threaded and the host never calls in from `can_tx`.
fn ecu() -> &'static mut Ecu {
    let ecu = &raw mut ECU;
    unsafe { &mut *ecu }
}

#[unsafe(no_mangle)]
extern "C" fn ecu_version() -> u32 {
    1 << 16 | 1 << 8
}

#[unsafe(no_mangle)]
extern "C" fn ecu_init() {
    *ecu() = Ecu::new();
}

#[unsafe(no_mangle)]
extern "C" fn ecu_can_rx(id: u32, lo: u32, hi: u32) {
    ecu().can_rx(Frame {
        id: id as u16,
        data: u64::from(hi) << 32 | u64::from(lo),
    });
}

#[unsafe(no_mangle)]
extern "C" fn ecu_tick() {
    ecu().tick(&mut |f| unsafe { can_tx(f.id.into(), f.data as u32, (f.data >> 32) as u32) });
}

#[panic_handler]
fn panic(_: &core::panic::PanicInfo) -> ! {
    core::arch::wasm32::unreachable()
}
