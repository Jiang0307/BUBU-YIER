//! 系統音訊擷取（Windows，WASAPI loopback）：取得「預設播放裝置正在輸出的聲音」。
//!
//! 不需要麥克風權限，也不影響播放；只在記憶體中即時分析，不錄音、不存檔。
//! 取回的聲音會轉成單聲道的 f32 取樣，交給 [`crate::tempo::TempoTracker`] 分析節拍與速度。

use windows::{
    core::Result,
    Win32::{
        Media::Audio::{
            eMultimedia, eRender, IAudioCaptureClient, IAudioClient, IMMDeviceEnumerator,
            MMDeviceEnumerator, AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_LOOPBACK,
            WAVEFORMATEX,
        },
        System::Com::{CoCreateInstance, CoTaskMemFree, CLSCTX_ALL},
    },
};

/// `AUDCLNT_BUFFERFLAGS_SILENT`：這個封包是靜音，資料內容不可使用。
const BUFFERFLAG_SILENT: u32 = 0x2;
/// 共用緩衝區長度（100 奈秒為單位）：100ms。
const BUFFER_DURATION: i64 = 1_000_000;

#[derive(Clone, Copy, PartialEq)]
enum SampleKind {
    Float32,
    Int16,
    Int32,
}

pub struct Loopback {
    client: IAudioClient,
    capture: IAudioCaptureClient,
    channels: usize,
    kind: SampleKind,
    pub sample_rate: u32,
}

impl Loopback {
    pub fn open() -> Result<Self> {
        unsafe {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
            let device = enumerator.GetDefaultAudioEndpoint(eRender, eMultimedia)?;
            let client: IAudioClient = device.Activate::<IAudioClient>(CLSCTX_ALL, None)?;

            let format: *mut WAVEFORMATEX = client.GetMixFormat()?;
            let channels = usize::from(std::ptr::addr_of!((*format).nChannels).read_unaligned());
            let sample_rate = std::ptr::addr_of!((*format).nSamplesPerSec).read_unaligned();
            let bits = std::ptr::addr_of!((*format).wBitsPerSample).read_unaligned();
            let tag = std::ptr::addr_of!((*format).wFormatTag).read_unaligned();
            // 共享模式的混音格式幾乎都是 32 位元浮點（WAVE_FORMAT_IEEE_FLOAT 或 EXTENSIBLE）
            let kind = match (bits, tag) {
                (16, _) => SampleKind::Int16,
                (32, 3) | (32, 0xFFFE) => SampleKind::Float32,
                (32, _) => SampleKind::Int32,
                _ => SampleKind::Float32,
            };

            let init = client.Initialize(
                AUDCLNT_SHAREMODE_SHARED,
                AUDCLNT_STREAMFLAGS_LOOPBACK,
                BUFFER_DURATION,
                0,
                format,
                None,
            );
            CoTaskMemFree(Some(format.cast()));
            init?;

            let capture: IAudioCaptureClient = client.GetService::<IAudioCaptureClient>()?;
            client.Start()?;
            Ok(Self {
                client,
                capture,
                channels: channels.max(1),
                kind,
                sample_rate,
            })
        }
    }

    /// 取出目前累積的所有聲音，轉成單聲道附加到 `out`。
    /// 靜音時 loopback 常常不會有任何封包，所以沒有資料是正常的。
    pub fn read(&mut self, out: &mut Vec<f32>) -> Result<()> {
        unsafe {
            loop {
                let available = self.capture.GetNextPacketSize()?;
                if available == 0 {
                    return Ok(());
                }
                let mut data: *mut u8 = std::ptr::null_mut();
                let mut frames = 0u32;
                let mut flags = 0u32;
                self.capture
                    .GetBuffer(&mut data, &mut frames, &mut flags, None, None)?;
                let frames_len = frames as usize;
                if flags & BUFFERFLAG_SILENT != 0 || data.is_null() {
                    out.extend(std::iter::repeat(0.0).take(frames_len));
                } else {
                    let total = frames_len * self.channels;
                    match self.kind {
                        SampleKind::Float32 => {
                            let samples = std::slice::from_raw_parts(data.cast::<f32>(), total);
                            self.downmix(samples.iter().copied(), out);
                        }
                        SampleKind::Int16 => {
                            let samples = std::slice::from_raw_parts(data.cast::<i16>(), total);
                            self.downmix(samples.iter().map(|&v| f32::from(v) / 32_768.0), out);
                        }
                        SampleKind::Int32 => {
                            let samples = std::slice::from_raw_parts(data.cast::<i32>(), total);
                            self.downmix(samples.iter().map(|&v| v as f32 / 2_147_483_648.0), out);
                        }
                    }
                }
                self.capture.ReleaseBuffer(frames)?;
            }
        }
    }

    /// 把交錯的多聲道取樣平均成單聲道。
    fn downmix(&self, samples: impl Iterator<Item = f32>, out: &mut Vec<f32>) {
        let mut sum = 0.0f32;
        let mut index = 0usize;
        for sample in samples {
            sum += sample;
            index += 1;
            if index == self.channels {
                out.push(sum / self.channels as f32);
                sum = 0.0;
                index = 0;
            }
        }
    }
}

impl Drop for Loopback {
    fn drop(&mut self) {
        let _ = unsafe { self.client.Stop() };
    }
}
