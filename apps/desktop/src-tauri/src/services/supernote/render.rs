//! Render one page of a [`Notebook`] to a greyscale PNG: the visible
//! layers composited bottom to top on white.
//!
//! `RATTA_RLE` layer data is `(colour code, n)` byte pairs. The run is
//! `n + 1` pixels when `n < 0x80`, otherwise `((n & 0x7f) + 1) << 7`
//! (so `0xFF` is 0x4000) — the rule of the vendor library's
//! `uncompresseDataByRLE`. Runs past the end of the page are clipped and
//! a short stream leaves the rest untouched; both are reported as a
//! warning, never an error.

use super::parser::{Notebook, Protocol, BG_LAYER};
use crate::domain::AppError;

pub struct RenderedPage {
    pub png: Vec<u8>,
    /// Layers that were clipped, incomplete or skipped.
    pub warnings: Vec<String>,
}

const WHITE: u8 = 0xFF;
const BLACK: u8 = 0x00;
const DARK_GREY: u8 = 0x9D;
const GREY: u8 = 0xC9;

/// Grey value for a colour code; `None` is transparent.
fn tone(code: u8, highres: bool) -> Option<u8> {
    match code {
        0x61 | 0x66 => Some(BLACK),
        0x63 | 0x67 => Some(DARK_GREY),
        0x64 | 0x68 => Some(GREY),
        0x65 => Some(WHITE),
        0x62 => None,
        0x9D | 0x9E if highres => Some(DARK_GREY),
        0xC9 | 0xCA if highres => Some(GREY),
        // Newer devices store anti-aliased edges as the grey itself.
        other if highres => Some(other),
        _ => None,
    }
}

/// Paint an RLE layer over `canvas`. Returns `false` when the stream
/// did not describe exactly `canvas.len()` pixels.
fn paint_rle(canvas: &mut [u8], data: &[u8], highres: bool) -> bool {
    let total = canvas.len();
    let (pairs, rest) = data.as_chunks::<2>();
    let mut exact = rest.is_empty();
    let mut pos = 0usize;
    for pair in pairs {
        if pos >= total {
            return false;
        }
        let n = pair[1] as usize;
        let run = if n < 0x80 {
            n + 1
        } else {
            ((n & 0x7f) + 1) << 7
        };
        let end = pos + run;
        if end > total {
            exact = false;
        }
        let end = end.min(total);
        if let Some(v) = tone(pair[0], highres) {
            canvas[pos..end].fill(v);
        }
        pos = end;
    }
    exact && pos == total
}

/// Paint a PNG layer (a custom page template) over `canvas`. Nothing is
/// painted unless the whole image decodes and has the page's size.
fn paint_png(canvas: &mut [u8], data: &[u8], width: u32, height: u32) -> Result<(), String> {
    let mut decoder = png::Decoder::new(data);
    decoder.set_transformations(png::Transformations::normalize_to_color8());
    let mut reader = decoder.read_info().map_err(|e| e.to_string())?;
    let info = reader.info();
    if info.width != width || info.height != height {
        return Err(format!(
            "image is {}x{}, the page is {width}x{height}",
            info.width, info.height
        ));
    }
    // Bounded: the dimensions equal the page's, at most 4 bytes a pixel.
    let mut buf = vec![0u8; reader.output_buffer_size()];
    let frame = reader.next_frame(&mut buf).map_err(|e| e.to_string())?;
    let channels = match frame.color_type {
        png::ColorType::Grayscale => 1,
        png::ColorType::GrayscaleAlpha => 2,
        png::ColorType::Rgb => 3,
        png::ColorType::Rgba => 4,
        png::ColorType::Indexed => return Err("unsupported palette image".into()),
    };
    let pixels = buf
        .get(..canvas.len() * channels)
        .ok_or("image is incomplete")?;
    let luma =
        |p: &[u8]| ((p[0] as u32 * 299 + p[1] as u32 * 587 + p[2] as u32 * 114) / 1000) as u8;
    for (dst, p) in canvas.iter_mut().zip(pixels.chunks_exact(channels)) {
        let (grey, alpha) = match channels {
            1 => (p[0], 255u32),
            2 => (p[0], p[1] as u32),
            3 => (luma(p), 255),
            _ => (luma(p), p[3] as u32),
        };
        *dst = ((grey as u32 * alpha + *dst as u32 * (255 - alpha)) / 255) as u8;
    }
    Ok(())
}

/// Render page `index` (0-based). `NotFound` when there is no such page.
pub fn render_page(notebook: &Notebook, index: usize) -> Result<RenderedPage, AppError> {
    let page = notebook
        .page(index)
        .ok_or_else(|| AppError::NotFound(format!("page {}", index + 1)))?;
    let mut canvas = vec![WHITE; page.width as usize * page.height as usize];
    let mut warnings = Vec::new();
    for layer in &page.layers {
        let data = notebook.layer_bytes(layer);
        match &layer.protocol {
            Protocol::Rle => {
                let exact = paint_rle(&mut canvas, data, notebook.highres());
                // A blank template background is stored with a shorter
                // run encoding; it is transparent either way.
                let blank_background = layer.name == BG_LAYER
                    && data.as_chunks::<2>().0.iter().all(|pair| pair[0] == 0x62);
                if !exact && !blank_background {
                    warnings.push(format!(
                        "layer {} is damaged; part of it may be missing",
                        layer.name
                    ));
                }
            }
            Protocol::Png => {
                if let Err(e) = paint_png(&mut canvas, data, page.width, page.height) {
                    warnings.push(format!("layer {} was skipped: {e}", layer.name));
                }
            }
            Protocol::Other => warnings.push(format!(
                "layer {} was skipped: unsupported format",
                layer.name
            )),
        }
    }

    let mut png_bytes = Vec::new();
    {
        let mut encoder = png::Encoder::new(&mut png_bytes, page.width, page.height);
        encoder.set_color(png::ColorType::Grayscale);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder
            .write_header()
            .map_err(|e| AppError::Io(format!("png: {e}")))?;
        writer
            .write_image_data(&canvas)
            .map_err(|e| AppError::Io(format!("png: {e}")))?;
    }
    Ok(RenderedPage {
        png: png_bytes,
        warnings,
    })
}
