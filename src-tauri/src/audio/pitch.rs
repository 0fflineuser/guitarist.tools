use serde::Serialize;

/// Detected guitar pitch emitted from the CoreAudio input stream.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NativePitchEvent {
    pub midi_note: i32,
    pub frequency: f64,
    pub cents: f64,
    pub clarity: f64,
}

const MIN_FREQ_HZ: f64 = 72.0; // Low D2 / E2 (82.4 Hz)
const MAX_FREQ_HZ: f64 = 1250.0; // High E fret 22 (1175 Hz)
const MIN_CLARITY: f64 = 0.68; // Tracks short palm-muted & fast 16th-note riffs cleanly
const YIN_THRESHOLD: f64 = 0.28;

/// Lightweight YIN pitch detector for guitar Dry DI (zero external dependencies, fast on 1536 samples).
pub fn detect_guitar_pitch(samples: &[f32], sample_rate: f64, min_rms: f32) -> Option<NativePitchEvent> {
    let n = samples.len();
    if n < 1024 {
        return None;
    }

    let mut sum_sq = 0.0_f64;
    for &s in samples {
        sum_sq += (s as f64) * (s as f64);
    }
    let rms = (sum_sq / n as f64).sqrt() as f32;
    if rms < min_rms {
        return None;
    }

    let half = n / 2;
    let min_tau = ((sample_rate / MAX_FREQ_HZ).floor() as usize).max(2);
    let max_tau = ((sample_rate / MIN_FREQ_HZ).ceil() as usize).min(half - 2);
    if min_tau >= max_tau {
        return None;
    }

    // Step 1 & 2: Difference function + Cumulative Mean Normalized Difference (CMND)
    let mut diff = vec![0.0_f64; max_tau + 1];
    let mut cmnd = vec![1.0_f64; max_tau + 1];
    let mut running_sum = 0.0_f64;

    for tau in 1..=max_tau {
        let mut d = 0.0_f64;
        // Stride by 2 in the correlation sum to stay ultra-fast (~0.2ms on 2048 samples)
        let mut j = 0;
        while j < half {
            let delta = (samples[j] - samples[j + tau]) as f64;
            d += delta * delta;
            j += 2;
        }
        diff[tau] = d;
        running_sum += d;
        cmnd[tau] = if running_sum > 1e-12 {
            d * (tau as f64) / running_sum
        } else {
            1.0
        };
    }

    // Step 3: Absolute threshold search for first dip below YIN_THRESHOLD
    let mut best_tau: Option<usize> = None;
    let mut tau = min_tau;
    while tau < max_tau {
        if cmnd[tau] < YIN_THRESHOLD {
            while tau + 1 < max_tau && cmnd[tau + 1] < cmnd[tau] {
                tau += 1;
            }
            best_tau = Some(tau);
            break;
        }
        tau += 1;
    }

    let tau_idx = best_tau?;
    let clarity = (1.0 - cmnd[tau_idx]).clamp(0.0, 1.0);
    if clarity < MIN_CLARITY {
        return None;
    }

    // Step 4: Parabolic interpolation around tau_idx for sub-sample frequency precision
    let better_tau = if tau_idx > 1 && tau_idx + 1 < cmnd.len() {
        let s0 = cmnd[tau_idx - 1];
        let s1 = cmnd[tau_idx];
        let s2 = cmnd[tau_idx + 1];
        let denom = 2.0 * (s0 - 2.0 * s1 + s2);
        if denom.abs() > 1e-12 {
            tau_idx as f64 + (s0 - s2) / denom
        } else {
            tau_idx as f64
        }
    } else {
        tau_idx as f64
    };

    let frequency = sample_rate / better_tau;
    if !(MIN_FREQ_HZ..=MAX_FREQ_HZ).contains(&frequency) {
        return None;
    }

    let midi_float = 69.0 + 12.0 * (frequency / 440.0).log2();
    let midi_note = midi_float.round() as i32;
    let exact_freq = 440.0 * 2.0_f64.powf((midi_note - 69) as f64 / 12.0);
    let cents = 1200.0 * (frequency / exact_freq).log2();

    Some(NativePitchEvent {
        midi_note,
        frequency: (frequency * 10.0).round() / 10.0,
        cents: (cents * 10.0).round() / 10.0,
        clarity: (clarity * 100.0).round() / 100.0,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::f32::consts::TAU;

    #[test]
    fn detects_guitar_low_e_and_a_notes_accurately() {
        let sr = 48_000.0;
        let make_wave = |freq: f32| -> Vec<f32> {
            (0..2048)
                .map(|i| {
                    let t = i as f32 / sr as f32;
                    0.12 * (TAU * freq * t).sin() + 0.04 * (TAU * freq * 2.0 * t).sin()
                })
                .collect()
        };

        let e2 = detect_guitar_pitch(&make_wave(82.41), sr, 0.008).expect("should detect E2");
        assert_eq!(e2.midi_note, 40);
        assert!(e2.cents.abs() < 5.0);

        let a3 = detect_guitar_pitch(&make_wave(220.0), sr, 0.008).expect("should detect A3");
        assert_eq!(a3.midi_note, 57);
        assert!(a3.cents.abs() < 5.0);
    }
}
