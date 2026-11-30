use serde::Serialize;

/// Result of a 5-ping physical impulse loopback round-trip test.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoopbackTestResult {
    pub success: bool,
    pub message: String,
    pub pings_ms: Vec<f64>,
    pub median_rtt_ms: f64,
    pub jitter_ms: f64,
    pub hal_reported_rtt_ms: f64,
    pub residual_trim_ms: f64,
}
