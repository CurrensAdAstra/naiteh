use tempfile::tempdir;

use super::import::{import_file, import_notebook_limited};
use super::parser::Notebook;
use super::render::render_page;
use super::testkit::*;
use super::SupernoteSession;
use crate::domain::AppError;

fn is_validation<T: std::fmt::Debug>(r: Result<T, AppError>) {
    assert!(matches!(r, Err(AppError::Validation(_))), "got {r:?}");
}

// ── parser ──────────────────────────────────────────────────────────

#[test]
fn parses_page_count_and_device_size() {
    let nb = Notebook::parse(build(&[simple_page(), simple_page(), simple_page()])).unwrap();
    assert_eq!(nb.page_count(), 3);
    assert_eq!(nb.page_size(0), Some((1404, 1872)));
    assert_eq!(nb.page_size(3), None);
}

#[test]
fn n5_device_is_1920_by_2560_and_horizontal_pages_are_swapped() {
    let page = PageSpec {
        orientation: Some("1090"),
        ..Default::default()
    };
    let bytes = build_with(
        &[PageSpec::default(), page],
        "note",
        "SN_FILE_VER_20230015",
        "N5",
    );
    let nb = Notebook::parse(bytes).unwrap();
    assert_eq!(nb.page_size(0), Some((1920, 2560)));
    assert_eq!(nb.page_size(1), Some((2560, 1920)));
}

#[test]
fn rejects_files_that_are_not_supernote_notes() {
    is_validation(Notebook::parse(
        b"hello world, this is not a note file at all".to_vec(),
    ));
    is_validation(Notebook::parse(Vec::new()));
    is_validation(Notebook::parse(b"noteSN_FILE_VER_20220011".to_vec()));
    let mark = build_with(&[simple_page()], "mark", "SN_FILE_VER_20220011", "N5X");
    is_validation(Notebook::parse(mark));
    let old = build_with(&[simple_page()], "note", "SN_FILE_ASA_20190529", "N5X");
    is_validation(Notebook::parse(old));
}

#[test]
fn rejects_addresses_outside_the_file_without_panicking() {
    let good = build(&[simple_page()]);
    let n = good.len();

    // Footer address beyond EOF.
    let mut bad = good.clone();
    bad[n - 4..].copy_from_slice(&u32::MAX.to_le_bytes());
    is_validation(Notebook::parse(bad));

    // Footer block length far larger than the file.
    let footer_at = u32::from_le_bytes(good[n - 4..].try_into().unwrap()) as usize;
    let mut bad = good.clone();
    bad[footer_at..footer_at + 4].copy_from_slice(&0x7fff_ffffu32.to_le_bytes());
    is_validation(Notebook::parse(bad));

    // Every truncation of a valid file is an error or a smaller valid
    // parse, never a panic.
    for cut in [0, 3, 24, 30, n / 2, n - 9, n - 5, n - 1] {
        let _ = Notebook::parse(good[..cut].to_vec());
    }
}

#[test]
fn rejects_page_and_bitmap_addresses_outside_the_file() {
    fn patch(bytes: &[u8], from: &str, to: &str) -> Vec<u8> {
        assert_eq!(from.len(), to.len());
        let s = from.as_bytes();
        let at = bytes
            .windows(s.len())
            .position(|w| w == s)
            .expect("pattern present");
        let mut out = bytes.to_vec();
        out[at..at + s.len()].copy_from_slice(to.as_bytes());
        out
    }
    let good = build(&[simple_page()]);
    let text = String::from_utf8_lossy(&good).into_owned();
    let page_key = text[text.rfind("<PAGE1:").unwrap()..]
        .split('>')
        .next()
        .unwrap()
        .to_string();
    let bad_page = format!("<PAGE1:{}", "9".repeat(page_key.len() - 7));
    is_validation(Notebook::parse(patch(&good, &page_key, &bad_page)));

    let bm_key = text[text.find("<LAYERBITMAP:").unwrap()..]
        .split('>')
        .next()
        .unwrap()
        .to_string();
    let bad_bm = format!("<LAYERBITMAP:{}", "9".repeat(bm_key.len() - 13));
    is_validation(Notebook::parse(patch(&good, &bm_key, &bad_bm)));
}

#[test]
fn rejects_pages_that_share_a_block_or_a_number() {
    // Security review S1/S2: thousands of footer entries naming one page
    // block multiply the parse work and the import output.
    let aliased = build_aliased(&[simple_page()], "note", "SN_FILE_VER_20220011", "N5X", 3);
    is_validation(Notebook::parse(aliased));

    // Two different blocks under the same page number.
    let good = build(&[simple_page(), simple_page()]);
    let at = good.windows(7).rposition(|w| w == b"<PAGE2:").unwrap();
    let mut dup = good.clone();
    dup[at + 5] = b'1';
    is_validation(Notebook::parse(dup));
}

#[test]
fn rejects_a_file_whose_metadata_exceeds_the_budget() {
    // Security review S3: parse work must not grow past a fixed budget.
    let pad = format!("<PAD:{}>", "x".repeat(1024 * 1024 - 64));
    let pages: Vec<PageSpec> = (0..17)
        .map(|_| PageSpec {
            extra: pad.clone(),
            ..Default::default()
        })
        .collect();
    is_validation(Notebook::parse(build(&pages)));
    // The same pages within the budget parse.
    let ok: Vec<PageSpec> = (0..3)
        .map(|_| PageSpec {
            extra: pad.clone(),
            ..Default::default()
        })
        .collect();
    assert_eq!(Notebook::parse(build(&ok)).unwrap().page_count(), 3);
}

#[test]
fn an_unknown_layer_format_is_skipped_without_echoing_its_name() {
    // Security review S1: the value is attacker-sized.
    let page = PageSpec {
        layers: vec![LayerSpec {
            name: "MAINLAYER",
            protocol: Box::leak("X".repeat(5000).into_boxed_str()),
            data: vec![1, 2, 3],
        }],
        ..Default::default()
    };
    let nb = Notebook::parse(build(&[page])).unwrap();
    let out = render_page(&nb, 0).unwrap();
    assert_eq!(out.warnings.len(), 1);
    assert!(out.warnings[0].len() < 100, "{}", out.warnings[0].len());
}

// ── render ──────────────────────────────────────────────────────────

fn px(buf: &[u8], at: usize) -> u8 {
    buf[at]
}

#[test]
fn renders_two_layers_on_white_at_device_size() {
    let total = W * H;
    // Runs chosen to cross the 0x80 and 0x4000 length encodings.
    let main = rle(&[(0x62, 100_000), (0x61, 300), (0x62, total - 100_300)]);
    let layer1 = stroke(0x64, 5, 3, total);
    let page = PageSpec {
        layers: vec![rle_layer("MAINLAYER", main), rle_layer("LAYER1", layer1)],
        ..Default::default()
    };
    let nb = Notebook::parse(build(&[page])).unwrap();
    let out = render_page(&nb, 0).unwrap();
    assert!(out.warnings.is_empty(), "{:?}", out.warnings);
    let (w, h, buf) = decode_png(&out.png);
    assert_eq!((w, h), (1404, 1872));
    assert_eq!(px(&buf, 99_999), 0xFF);
    assert_eq!(px(&buf, 100_000), 0x00);
    assert_eq!(px(&buf, 100_299), 0x00);
    assert_eq!(px(&buf, 100_300), 0xFF);
    assert_eq!(&buf[4..9], &[0xFF, 0xC9, 0xC9, 0xC9, 0xFF]);
    let dark = buf.iter().filter(|&&p| p != 0xFF).count();
    assert_eq!(dark, 303);
}

#[test]
fn colour_codes_map_to_the_device_tones() {
    let total = W * H;
    let codes = [0x61u8, 0x63, 0x64, 0x65, 0x66, 0x67, 0x68, 0x20];
    let mut runs: Vec<(u8, usize)> = codes.iter().map(|&c| (c, 1)).collect();
    runs.push((0x62, total - codes.len()));
    let page = PageSpec {
        layers: vec![rle_layer("MAINLAYER", rle(&runs))],
        ..Default::default()
    };
    let nb = Notebook::parse(build(&[page])).unwrap();
    let (_, _, buf) = decode_png(&render_page(&nb, 0).unwrap().png);
    assert_eq!(&buf[..8], &[0x00, 0x9D, 0xC9, 0xFF, 0x00, 0x9D, 0xC9, 0xFF]);
}

#[test]
fn newer_files_keep_anti_aliasing_greys() {
    let total = 1920 * 2560;
    let page = PageSpec {
        layers: vec![rle_layer(
            "MAINLAYER",
            rle(&[(0x9D, 1), (0xCA, 1), (0x20, 1), (0x62, total - 3)]),
        )],
        ..Default::default()
    };
    let bytes = build_with(&[page], "note", "SN_FILE_VER_20230015", "N5");
    let nb = Notebook::parse(bytes).unwrap();
    let (w, _, buf) = decode_png(&render_page(&nb, 0).unwrap().png);
    assert_eq!(w, 1920);
    assert_eq!(&buf[..4], &[0x9D, 0xC9, 0x20, 0xFF]);
}

#[test]
fn hidden_layer_is_skipped_and_layerseq_decides_what_is_on_top() {
    let total = W * H;
    let layers = || {
        vec![
            rle_layer("MAINLAYER", stroke(0x61, 0, 4, total)),
            rle_layer("LAYER1", stroke(0x64, 2, 4, total)),
        ]
    };
    // LAYER1 on top.
    let top1 = PageSpec {
        layers: layers(),
        layerseq: Some("LAYER1,MAINLAYER,BGLAYER"),
        ..Default::default()
    };
    // MAINLAYER on top.
    let top_main = PageSpec {
        layers: layers(),
        layerseq: Some("MAINLAYER,LAYER1,BGLAYER"),
        ..Default::default()
    };
    // LAYER1 hidden.
    let hidden = PageSpec {
        layers: layers(),
        layerinfo: Some(
            r##"[{"layerId"#1,"name"#"Layer 1","isVisible"#false},{"layerId"#0,"name"#"Main Layer","isVisible"#true}]"##,
        ),
        ..Default::default()
    };
    let nb = Notebook::parse(build(&[top1, top_main, hidden])).unwrap();
    let first = |i| decode_png(&render_page(&nb, i).unwrap().png).2[..7].to_vec();
    assert_eq!(first(0), [0, 0, 0xC9, 0xC9, 0xC9, 0xC9, 0xFF]);
    assert_eq!(first(1), [0, 0, 0, 0, 0xC9, 0xC9, 0xFF]);
    assert_eq!(first(2), [0, 0, 0, 0, 0xFF, 0xFF, 0xFF]);
}

#[test]
fn corrupt_bitmaps_are_clipped_and_warned() {
    let total = W * H;
    let overlong = rle(&[(0x61, total + 50_000)]);
    let short = rle(&[(0x61, 10)]);
    let odd = vec![0x61, 0x03, 0x61];
    let pages: Vec<PageSpec> = [overlong, short, odd]
        .into_iter()
        .map(|d| PageSpec {
            layers: vec![rle_layer("MAINLAYER", d)],
            ..Default::default()
        })
        .collect();
    let nb = Notebook::parse(build(&pages)).unwrap();

    let a = render_page(&nb, 0).unwrap();
    assert_eq!(a.warnings.len(), 1);
    let (_, _, buf) = decode_png(&a.png);
    assert_eq!(buf.len(), total);
    assert!(buf.iter().all(|&p| p == 0));

    let b = render_page(&nb, 1).unwrap();
    assert_eq!(b.warnings.len(), 1);
    let (_, _, buf) = decode_png(&b.png);
    assert_eq!(buf.iter().filter(|&&p| p == 0).count(), 10);

    assert_eq!(render_page(&nb, 2).unwrap().warnings.len(), 1);
    assert!(matches!(render_page(&nb, 3), Err(AppError::NotFound(_))));
}

#[test]
fn short_blank_background_is_not_a_warning() {
    let page = PageSpec {
        layers: vec![
            rle_layer("BGLAYER", rle(&[(0x62, 0x400)])),
            rle_layer("MAINLAYER", stroke(0x61, 0, 1, W * H)),
        ],
        ..Default::default()
    };
    let nb = Notebook::parse(build(&[page])).unwrap();
    assert!(render_page(&nb, 0).unwrap().warnings.is_empty());

    // Code review R7: a cut-short background that has ink is damaged.
    let ruled = PageSpec {
        layers: vec![rle_layer("BGLAYER", rle(&[(0x62, 100), (0x61, 50)]))],
        ..Default::default()
    };
    let nb = Notebook::parse(build(&[ruled])).unwrap();
    assert_eq!(render_page(&nb, 0).unwrap().warnings.len(), 1);
}

#[test]
fn refusals_say_what_is_wrong() {
    let msg = |bytes: Vec<u8>| match Notebook::parse(bytes) {
        Err(AppError::Validation(m)) => m,
        other => panic!("{other:?}"),
    };
    assert!(msg(b"plain text, long enough to hold a header".to_vec())
        .contains("not a Supernote note file"));
    let mark = build_with(&[simple_page()], "mark", "SN_FILE_VER_20220011", "N5X");
    assert!(msg(mark).contains(".mark"));
}

#[test]
fn png_background_is_used_when_it_matches_the_page_and_skipped_otherwise() {
    fn grey_png(w: u32, h: u32, v: u8) -> Vec<u8> {
        let mut out = Vec::new();
        {
            let mut enc = png::Encoder::new(&mut out, w, h);
            enc.set_color(png::ColorType::Grayscale);
            enc.set_depth(png::BitDepth::Eight);
            let mut wr = enc.write_header().unwrap();
            wr.write_image_data(&vec![v; (w * h) as usize]).unwrap();
        }
        out
    }
    let bg = |data| PageSpec {
        layers: vec![
            LayerSpec {
                name: "BGLAYER",
                protocol: "PNG",
                data,
            },
            rle_layer("MAINLAYER", stroke(0x61, 0, 1, W * H)),
        ],
        ..Default::default()
    };
    let nb = Notebook::parse(build(&[
        bg(grey_png(1404, 1872, 0x80)),
        bg(grey_png(10, 10, 0x80)),
        bg(b"not a png".to_vec()),
    ]))
    .unwrap();
    let ok = render_page(&nb, 0).unwrap();
    assert!(ok.warnings.is_empty());
    assert_eq!(&decode_png(&ok.png).2[..2], &[0x00, 0x80]);
    for i in [1, 2] {
        let r = render_page(&nb, i).unwrap();
        assert_eq!(r.warnings.len(), 1);
        assert_eq!(&decode_png(&r.png).2[..2], &[0x00, 0xFF]);
    }
}

// ── import ──────────────────────────────────────────────────────────

fn write_note(dir: &std::path::Path, name: &str, bytes: &[u8]) -> std::path::PathBuf {
    let p = dir.join(name);
    std::fs::write(&p, bytes).unwrap();
    p
}

#[test]
fn imports_a_two_page_file_as_a_bundle() {
    let vault = tempdir().unwrap();
    let src = tempdir().unwrap();
    let file = write_note(
        src.path(),
        "Meeting 12.note",
        &build(&[simple_page(), simple_page()]),
    );
    let mut progress = Vec::new();
    let note = import_file(vault.path(), &file, || (), |d, t| progress.push((d, t))).unwrap();
    assert_eq!(note.source_title, "Meeting 12");
    assert_eq!(note.rel_path, "notes/supernote/meeting-12/index.md");
    assert_eq!(note.page_count, 2);
    assert!(note.warnings.is_empty());
    assert_eq!(progress, vec![(0, 2), (1, 2), (2, 2)]);

    let dir = vault.path().join("notes/supernote/meeting-12");
    let body = std::fs::read_to_string(dir.join("index.md")).unwrap();
    assert!(body.starts_with("---\ntitle: \"Meeting 12\"\n"), "{body}");
    assert!(body.contains("\ncreated: "));
    assert!(body.contains("\nimported_from: supernote\n"));
    assert!(!body.contains("import_warnings"));
    let p1 = body.find("![Page 1](page-001.png)").unwrap();
    let p2 = body.find("![Page 2](page-002.png)").unwrap();
    assert!(p1 < p2);
    for name in ["page-001.png", "page-002.png"] {
        let (w, h, _) = decode_png(&std::fs::read(dir.join(name)).unwrap());
        assert_eq!((w, h), (1404, 1872));
    }
    // The source is untouched.
    assert_eq!(
        std::fs::read(&file).unwrap(),
        build(&[simple_page(), simple_page()])
    );
}

#[test]
fn importing_the_same_name_twice_keeps_both() {
    let vault = tempdir().unwrap();
    let src = tempdir().unwrap();
    let file = write_note(src.path(), "Meeting 12.note", &build(&[simple_page()]));
    let first = import_file(vault.path(), &file, || (), |_, _| {}).unwrap();
    let before = std::fs::read(vault.path().join(&first.rel_path)).unwrap();
    let second = import_file(vault.path(), &file, || (), |_, _| {}).unwrap();
    assert_eq!(second.rel_path, "notes/supernote/meeting-12-2/index.md");
    assert_eq!(
        std::fs::read(vault.path().join(&first.rel_path)).unwrap(),
        before
    );
}

#[test]
fn an_invalid_file_writes_nothing() {
    let vault = tempdir().unwrap();
    let src = tempdir().unwrap();
    let file = write_note(src.path(), "bad.note", b"definitely not a notebook file");
    is_validation(import_file(vault.path(), &file, || (), |_, _| {}));
    assert!(!vault.path().join("notes").exists());

    let empty = write_note(src.path(), "empty.note", &build(&[]));
    is_validation(import_file(vault.path(), &empty, || (), |_, _| {}));
    assert!(!vault.path().join("notes").exists());
}

#[test]
fn page_warnings_reach_the_front_matter() {
    let vault = tempdir().unwrap();
    let src = tempdir().unwrap();
    let page = PageSpec {
        layers: vec![rle_layer("MAINLAYER", rle(&[(0x61, 10)]))],
        ..Default::default()
    };
    let file = write_note(src.path(), "w.note", &build(&[simple_page(), page]));
    let note = import_file(vault.path(), &file, || (), |_, _| {}).unwrap();
    assert_eq!(note.warnings.len(), 1);
    assert!(
        note.warnings[0].starts_with("page 2:"),
        "{:?}",
        note.warnings
    );
    let body = std::fs::read_to_string(vault.path().join(&note.rel_path)).unwrap();
    assert!(body.contains("import_warnings:\n  - \"page 2:"), "{body}");
}

#[cfg(unix)]
#[test]
fn import_refuses_a_notes_folder_that_leads_out_of_the_vault() {
    let vault = tempdir().unwrap();
    let outside = tempdir().unwrap();
    let src = tempdir().unwrap();
    std::os::unix::fs::symlink(outside.path(), vault.path().join("notes")).unwrap();
    let file = write_note(src.path(), "a.note", &build(&[simple_page()]));
    let r = import_file(vault.path(), &file, || (), |_, _| {});
    assert!(matches!(r, Err(AppError::InvalidPath(_))), "{r:?}");
    assert_eq!(std::fs::read_dir(outside.path()).unwrap().count(), 0);
}

#[test]
fn an_import_that_outgrows_its_budget_is_refused_and_removed() {
    // Security review S2: output must be bounded by the input.
    let vault = tempdir().unwrap();
    let nb = Notebook::parse(build(&[simple_page(), simple_page()])).unwrap();
    let r = import_notebook_limited(vault.path(), "big", None, &nb, 1000, || (), |_, _| {});
    is_validation(r);
    assert!(!vault.path().join("notes/supernote/big").exists());
    // The real budget lets an ordinary notebook through.
    assert!(super::import::output_budget(&nb) > 1024 * 1024);
}

#[test]
fn a_folder_is_not_a_note_file() {
    let dir = tempdir().unwrap();
    is_validation(Notebook::open(dir.path()));
}

// ── session ─────────────────────────────────────────────────────────

#[test]
fn session_serves_only_the_current_document() {
    let session = SupernoteSession::default();
    assert!(matches!(session.get(1), Err(AppError::NotFound(_))));
    let nb = || Notebook::parse(build(&[simple_page()])).unwrap();
    let a = session.open("a".into(), None, nb());
    assert_eq!(session.get(a).unwrap().title, "a");
    let b = session.open("b".into(), None, nb());
    assert_ne!(a, b);
    assert!(matches!(session.get(a), Err(AppError::NotFound(_))));
    session.close(a); // stale close is a no-op
    assert_eq!(session.get(b).unwrap().title, "b");
    session.close(b);
    assert!(matches!(session.get(b), Err(AppError::NotFound(_))));
    // Locking the app drops whatever is open (security review S4).
    let c = session.open("c".into(), None, nb());
    session.clear();
    assert!(matches!(session.get(c), Err(AppError::NotFound(_))));
}
