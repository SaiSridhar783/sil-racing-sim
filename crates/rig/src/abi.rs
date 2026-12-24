//! Exports for the host. Sound because an instance is single threaded and the host never calls in from `can_tx`.
use crate::{
    Rig, TRACK_NAMES,
    tables::{Channels, Params},
};
use bus::Frame;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn can_tx(id: u32, lo: u32, hi: u32);
}

static mut PARAMS: Params = Params::DEFAULT;
static mut CHANNELS: Channels = Channels::DEFAULT;
static mut RIG: Option<Rig> = None;

fn rig() -> &'static mut Rig {
    let rig = &raw mut RIG;
    unsafe { &mut *rig }.as_mut().expect("rig_init first")
}

fn tables() -> (&'static Params, &'static mut Channels) {
    let (params, channels) = (&raw const PARAMS, &raw mut CHANNELS);
    unsafe { (&*params, &mut *channels) }
}

fn names(table: u32) -> &'static str {
    match table {
        0 => Params::NAMES,
        1 => Channels::NAMES,
        _ => TRACK_NAMES,
    }
}

#[unsafe(no_mangle)]
extern "C" fn rig_init() {
    let (params, channels) = tables();
    *channels = Channels::DEFAULT;
    let rig = Rig::new(params);
    rig.log(channels);
    unsafe { RIG = Some(rig) };
}

#[unsafe(no_mangle)]
extern "C" fn rig_step() {
    let (params, channels) = tables();
    rig().step(params, channels, &mut |f| unsafe {
        can_tx(f.id.into(), f.data as u32, (f.data >> 32) as u32)
    });
}

#[unsafe(no_mangle)]
extern "C" fn rig_can_rx(id: u32, lo: u32, hi: u32) {
    rig().can_rx(Frame {
        id: id as u16,
        data: u64::from(hi) << 32 | u64::from(lo),
    });
}

#[unsafe(no_mangle)]
extern "C" fn rig_params() -> *mut f64 {
    (&raw mut PARAMS).cast()
}

#[unsafe(no_mangle)]
extern "C" fn rig_channels() -> *const f64 {
    (&raw const CHANNELS).cast()
}

#[unsafe(no_mangle)]
extern "C" fn rig_names(table: u32) -> *const u8 {
    names(table).as_ptr()
}

#[unsafe(no_mangle)]
extern "C" fn rig_names_len(table: u32) -> usize {
    names(table).len()
}

#[unsafe(no_mangle)]
extern "C" fn rig_track() -> *const f64 {
    rig().table.as_ptr()
}

#[unsafe(no_mangle)]
extern "C" fn rig_track_nodes() -> usize {
    rig().table.len() / TRACK_NAMES.lines().count()
}
