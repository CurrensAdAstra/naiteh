//! Builds synthetic `.note` files for tests (layout: see `parser.rs`).

pub const W: usize = 1404;
pub const H: usize = 1872;

pub struct LayerSpec {
    pub name: &'static str,
    pub protocol: &'static str,
    pub data: Vec<u8>,
}

#[derive(Default)]
pub struct PageSpec {
    pub layers: Vec<LayerSpec>,
    pub layerseq: Option<&'static str>,
    pub layerinfo: Option<&'static str>,
    pub orientation: Option<&'static str>,
    /// Extra raw `<KEY:VALUE>` text appended to the page block.
    pub extra: String,
}

/// Encode `(colour code, pixel count)` runs the way the device does.
pub fn rle(runs: &[(u8, usize)]) -> Vec<u8> {
    let mut out = Vec::new();
    for &(code, mut len) in runs {
        while len >= 0x4000 {
            out.extend([code, 0xFF]);
            len -= 0x4000;
        }
        if len >= 0x80 {
            out.extend([code, 0x80 | ((len >> 7) as u8 - 1)]);
            len &= 0x7f;
        }
        if len > 0 {
            out.extend([code, len as u8 - 1]);
        }
    }
    out
}

/// A layer that is transparent except for `len` pixels of `code`
/// starting at pixel offset `at` (row-major).
pub fn stroke(code: u8, at: usize, len: usize, total: usize) -> Vec<u8> {
    rle(&[(0x62, at), (code, len), (0x62, total - at - len)])
}

pub fn rle_layer(name: &'static str, data: Vec<u8>) -> LayerSpec {
    LayerSpec {
        name,
        protocol: "RATTA_RLE",
        data,
    }
}

fn block(out: &mut Vec<u8>, payload: &[u8]) -> usize {
    let at = out.len();
    out.extend((payload.len() as u32).to_le_bytes());
    out.extend(payload);
    at
}

pub fn build(pages: &[PageSpec]) -> Vec<u8> {
    build_with(pages, "note", "SN_FILE_VER_20220011", "N5X")
}

pub fn build_with(pages: &[PageSpec], kind: &str, signature: &str, equipment: &str) -> Vec<u8> {
    build_aliased(pages, kind, signature, equipment, 0)
}

/// Like `build_with`, plus `aliases` extra `PAGE<n>` footer entries that
/// all point at the first page's block (a hostile file).
pub fn build_aliased(
    pages: &[PageSpec],
    kind: &str,
    signature: &str,
    equipment: &str,
    aliases: usize,
) -> Vec<u8> {
    let mut out = Vec::new();
    out.extend(kind.as_bytes());
    out.extend(signature.as_bytes());
    let header = block(
        &mut out,
        format!("<MODULE_LABEL:SNFILE_FEATURE><FILE_TYPE:NOTE><APPLY_EQUIPMENT:{equipment}>")
            .as_bytes(),
    );
    let mut footer = format!("<FILE_FEATURE:{header}>");
    for (i, page) in pages.iter().enumerate() {
        let mut meta = String::from("<PAGESTYLE:style_white>");
        for layer in &page.layers {
            let bitmap = block(&mut out, &layer.data);
            let at = block(
                &mut out,
                format!(
                    "<LAYERTYPE:NOTE><LAYERPROTOCOL:{}><LAYERNAME:{}><LAYERBITMAP:{bitmap}>",
                    layer.protocol, layer.name
                )
                .as_bytes(),
            );
            meta.push_str(&format!("<{}:{at}>", layer.name));
        }
        if let Some(seq) = page.layerseq {
            meta.push_str(&format!("<LAYERSEQ:{seq}>"));
        }
        if let Some(info) = page.layerinfo {
            meta.push_str(&format!("<LAYERINFO:{info}>"));
        }
        if let Some(o) = page.orientation {
            meta.push_str(&format!("<ORIENTATION:{o}>"));
        }
        meta.push_str(&page.extra);
        let at = block(&mut out, meta.as_bytes());
        footer.push_str(&format!("<PAGE{}:{at}>", i + 1));
        if i == 0 {
            for n in 0..aliases {
                footer.push_str(&format!("<PAGE{}:{at}>", pages.len() + 1 + n));
            }
        }
    }
    let footer_at = block(&mut out, footer.as_bytes());
    out.extend(b"tail");
    out.extend((footer_at as u32).to_le_bytes());
    out
}

/// A page with one black stroke on the main layer.
pub fn simple_page() -> PageSpec {
    PageSpec {
        layers: vec![rle_layer("MAINLAYER", stroke(0x61, 10, 5, W * H))],
        ..Default::default()
    }
}

/// Decode a greyscale PNG produced by the renderer.
pub fn decode_png(bytes: &[u8]) -> (u32, u32, Vec<u8>) {
    let mut reader = png::Decoder::new(bytes).read_info().unwrap();
    let mut buf = vec![0; reader.output_buffer_size()];
    let info = reader.next_frame(&mut buf).unwrap();
    assert_eq!(info.color_type, png::ColorType::Grayscale);
    buf.truncate(info.buffer_size());
    (info.width, info.height, buf)
}
