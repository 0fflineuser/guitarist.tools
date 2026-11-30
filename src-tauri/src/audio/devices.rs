use cpal::traits::DeviceTrait;
use cpal::{BufferSize, SampleFormat, SampleRate, StreamConfig, SupportedBufferSize};

const FRACTAL_KEYWORDS: &[&str] = &["FRACTAL", "AXE-FX", "AM4", "FM3", "FM9"];

const AUDIO_INTERFACE_KEYWORDS: &[&str] = &[
    // Amp modelers & multi-FX
    "FRACTAL",
    "AXE-FX",
    "AM4",
    "FM3",
    "FM9",
    "HELIX",
    "HX STOMP",
    "POD GO",
    "LINE 6",
    "QUAD CORTEX",
    "NANO CORTEX",
    "NEURAL DSP",
    "KEMPER",
    "TONEX",
    "AXE I/O",
    "KATANA",
    "GT-1000",
    "GX-100",
    "BOSS",
    "TONE MASTER",
    "HEADRUSH",
    "AMPERO",
    "MOOER",
    "SPARK",
    "THR10",
    "THR30",
    "TWO NOTES",
    // Dedicated USB / Thunderbolt audio interfaces
    "SCARLETT",
    "CLARETT",
    "FOCUSRITE",
    "VOLT",
    "APOLLO",
    "UNIVERSAL AUDIO",
    "AUDIENT",
    "EVO 4",
    "EVO 8",
    "EVO 16",
    "SSL 2",
    "SOLID STATE LOGIC",
    "PRESONUS",
    "AUDIOBOX",
    "QUANTUM",
    "MOTU",
    "ULTRALITE",
    "STEINBERG",
    "UR22",
    "UR44",
    "BEHRINGER",
    "UMC",
    "U-PHORIA",
    "BABYFACE",
    "FIREFACE",
    "RME",
    "MINIFUSE",
    "ARTURIA",
    "APOGEE",
    "KOMPLETE AUDIO",
    "M-AUDIO",
    "M-TRACK",
    "ANTELOPE",
    "ZOOM U-",
    "LIVETRAK",
    "TASCAM",
    "ROLAND RUBIX",
    "OCTA-CAPTURE",
];

pub fn is_fractal_device(name: &str) -> bool {
    let upper = name.to_uppercase();
    FRACTAL_KEYWORDS.iter().any(|kw| upper.contains(kw))
}

/// Returns true for known guitar amp modelers and dedicated USB/Thunderbolt audio interfaces.
pub fn is_guitar_interface_or_modeler(name: &str) -> bool {
    let upper = name.to_uppercase();
    AUDIO_INTERFACE_KEYWORDS.iter().any(|kw| upper.contains(kw))
}

pub fn select_device<I: Iterator<Item = cpal::Device>>(
    devices: I,
    requested_name: Option<&str>,
    fallback: Option<cpal::Device>,
) -> Option<cpal::Device> {
    let all: Vec<cpal::Device> = devices.collect();
    if let Some(name) = requested_name {
        if !name.trim().is_empty() {
            if let Some(found) = all.iter().find(|d| d.name().ok().as_deref() == Some(name)) {
                return Some(found.clone());
            }
        }
    }
    // Prefer any connected guitar amp modeler or dedicated USB audio interface over built-in laptop I/O
    if let Some(iface) = all.iter().find(|d| {
        d.name()
            .ok()
            .map(|n| is_guitar_interface_or_modeler(&n))
            .unwrap_or(false)
    }) {
        return Some(iface.clone());
    }
    fallback.or_else(|| all.into_iter().next())
}

#[derive(Debug, Clone)]
pub struct ResolvedStreamSpec {
    pub config: StreamConfig,
    pub sample_format: SampleFormat,
    pub effective_buffer_frames: u32,
}

fn pick_best_buffer(supported: &SupportedBufferSize, requested: u32) -> (BufferSize, u32) {
    match *supported {
        SupportedBufferSize::Range { min, max } => {
            let lo = min.max(16);
            let hi = max.min(2048).max(lo);
            let clamped = requested.clamp(lo, hi);
            (BufferSize::Fixed(clamped), clamped)
        }
        SupportedBufferSize::Unknown => (BufferSize::Default, requested.clamp(64, 512)),
    }
}

fn format_priority(fmt: SampleFormat) -> u8 {
    match fmt {
        SampleFormat::F32 => 0,
        SampleFormat::I16 => 1,
        SampleFormat::U16 => 2,
        _ => 3,
    }
}

/// Resolves a cross-platform stream config (CoreAudio / WASAPI / ALSA) honoring the device's
/// native sample format (`F32`, `I16`, or `U16`), supported sample rate, and buffer size bounds.
pub fn resolve_stream_spec(
    device: &cpal::Device,
    is_input: bool,
    requested_buffer_frames: u32,
) -> Result<ResolvedStreamSpec, String> {
    let clamped_req = requested_buffer_frames.clamp(32, 512);
    let default_cfg = if is_input {
        device.default_input_config()
    } else {
        device.default_output_config()
    }
    .map_err(|e| format!("Failed to read default audio config: {e}"))?;

    let default_sr = default_cfg.sample_rate().0;
    let default_channels = default_cfg.channels();
    let default_fmt = default_cfg.sample_format();

    let supported_ranges: Vec<cpal::SupportedStreamConfigRange> = if is_input {
        device
            .supported_input_configs()
            .map(|iter| iter.collect())
            .unwrap_or_default()
    } else {
        device
            .supported_output_configs()
            .map(|iter| iter.collect())
            .unwrap_or_default()
    };

    // Prefer ranges matching default channel count and F32 > I16 > U16 sample format
    let mut best_range: Option<&cpal::SupportedStreamConfigRange> = None;
    for r in &supported_ranges {
        if format_priority(r.sample_format()) >= 3 {
            continue;
        }
        let matches_ch = r.channels() == default_channels;
        let prefer_this = match best_range {
            None => true,
            Some(prev) => {
                let prev_ch = prev.channels() == default_channels;
                if matches_ch != prev_ch {
                    matches_ch
                } else {
                    format_priority(r.sample_format()) < format_priority(prev.sample_format())
                }
            }
        };
        if prefer_this {
            best_range = Some(r);
        }
    }

    if let Some(range) = best_range {
        let min_sr = range.min_sample_rate().0;
        let max_sr = range.max_sample_rate().0;
        let chosen_sr = if 48_000 >= min_sr && 48_000 <= max_sr {
            48_000
        } else if default_sr >= min_sr && default_sr <= max_sr {
            default_sr
        } else if 44_100 >= min_sr && 44_100 <= max_sr {
            44_100
        } else {
            min_sr
        };
        let (buffer_size, effective_buffer_frames) =
            pick_best_buffer(range.buffer_size(), clamped_req);
        return Ok(ResolvedStreamSpec {
            config: StreamConfig {
                channels: range.channels(),
                sample_rate: SampleRate(chosen_sr),
                buffer_size,
            },
            sample_format: range.sample_format(),
            effective_buffer_frames,
        });
    }

    let (buffer_size, effective_buffer_frames) =
        pick_best_buffer(default_cfg.buffer_size(), clamped_req);
    Ok(ResolvedStreamSpec {
        config: StreamConfig {
            channels: default_channels,
            sample_rate: SampleRate(default_sr.max(44_100)),
            buffer_size,
        },
        sample_format: default_fmt,
        effective_buffer_frames,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_diverse_guitar_modelers_and_audio_interfaces() {
        for name in [
            "Fractal Audio Systems AM4",
            "Focusrite Scarlett 2i2 USB",
            "Line 6 Helix",
            "Neural DSP Quad Cortex",
            "Universal Audio Volt 2",
            "Audient iD14",
            "BOSS KATANA",
            "IK Multimedia TONEX Pedal",
            "Kemper Profiler",
            "Behringer UMC204HD 192k",
            "MOTU M2",
        ] {
            assert!(
                is_guitar_interface_or_modeler(name),
                "Expected '{name}' to be recognized as an audio interface/modeler"
            );
        }

        assert!(is_fractal_device("Fractal Audio Systems AM4"));
        assert!(!is_fractal_device("Focusrite Scarlett 2i2 USB"));
        assert!(!is_guitar_interface_or_modeler("MacBook Pro Microphone"));
        assert!(!is_guitar_interface_or_modeler("Realtek High Definition Audio"));
    }
}
