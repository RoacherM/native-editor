//! Line-based gutter diff decoration computation for Aed's editor.
//! Exact semantic match with JS `computeGutterDiffDecorationsJs`, returning
//! compact flat `[start_line, end_line, kind]` triples (`1=modified, 2=added, 3=deleted`).

use std::collections::HashMap;

pub const MAX_GUTTER_DIFF_LINES: usize = 3000;
pub const MAX_LCS_SPAN: usize = 400;

pub const KIND_MODIFIED: u32 = 1;
pub const KIND_ADDED: u32 = 2;
pub const KIND_DELETED: u32 = 3;

fn split_limited_lines(text: &str, max_lines: usize) -> Vec<&str> {
    text.split('\n').take(max_lines).collect()
}

fn common_line_edges(a: &[&str], b: &[&str]) -> (usize, usize) {
    let head = a.iter().zip(b.iter()).take_while(|(x, y)| x == y).count();
    let max_tail = (a.len() - head).min(b.len() - head);
    let tail = a[a.len() - max_tail..]
        .iter()
        .rev()
        .zip(b[b.len() - max_tail..].iter().rev())
        .take_while(|(x, y)| x == y)
        .count();
    (head, tail)
}

fn push_block_diff(out: &mut Vec<u32>, cur_start: u32, removed: u32, added: u32) {
    let modified = removed.min(added);
    if modified > 0 {
        out.extend_from_slice(&[cur_start, cur_start + modified, KIND_MODIFIED]);
    }
    if added > removed {
        out.extend_from_slice(&[cur_start + modified, cur_start + added, KIND_ADDED]);
    }
    if removed > added {
        out.extend_from_slice(&[cur_start + added, cur_start + added, KIND_DELETED]);
    }
}

fn intern_slice<'a>(slice: &[&'a str], table: &mut HashMap<&'a str, u32>, next_id: &mut u32) -> Vec<u32> {
    slice
        .iter()
        .map(|&line| {
            *table.entry(line).or_insert_with(|| {
                let id = *next_id;
                *next_id += 1;
                id
            })
        })
        .collect()
}

fn build_lcs_table(a: &[u32], b: &[u32]) -> Vec<u32> {
    let m = a.len();
    let n = b.len();
    let cols = n + 1;
    let mut dp = vec![0u32; (m + 1) * cols];
    for i in (0..m).rev() {
        let row_cur = i * cols;
        let row_next = (i + 1) * cols;
        let ai = a[i];
        for j in (0..n).rev() {
            dp[row_cur + j] = if ai == b[j] {
                dp[row_next + j + 1] + 1
            } else {
                dp[row_next + j].max(dp[row_cur + j + 1])
            };
        }
    }
    dp
}

fn emit_anchored_diff(before: &[&str], after: &[&str], head: usize, m: usize, n: usize) -> Vec<u32> {
    let mut table: HashMap<&str, u32> = HashMap::with_capacity(m + n);
    let mut next_id = 0u32;
    let id_a = intern_slice(&before[head..head + m], &mut table, &mut next_id);
    let id_b = intern_slice(&after[head..head + n], &mut table, &mut next_id);
    let dp = build_lcs_table(&id_a, &id_b);
    let cols = n + 1;

    let mut out = Vec::new();
    let mut i = 0usize;
    let mut j = 0usize;
    let mut prev_a = head;
    let mut prev_b = head;
    while i < m && j < n {
        if id_a[i] == id_b[j] {
            let anchor_a = head + i;
            let anchor_b = head + j;
            let removed = anchor_a - prev_a;
            let added = anchor_b - prev_b;
            if removed > 0 || added > 0 {
                push_block_diff(&mut out, prev_b as u32, removed as u32, added as u32);
            }
            prev_a = anchor_a + 1;
            prev_b = anchor_b + 1;
            i += 1;
            j += 1;
        } else if dp[(i + 1) * cols + j] >= dp[i * cols + (j + 1)] {
            i += 1;
        } else {
            j += 1;
        }
    }
    let removed = (head + m) - prev_a;
    let added = (head + n) - prev_b;
    if removed > 0 || added > 0 {
        push_block_diff(&mut out, prev_b as u32, removed as u32, added as u32);
    }
    out
}

pub fn gutter_diff(base: &str, current: &str) -> Vec<u32> {
    if base == current {
        return Vec::new();
    }
    let before = split_limited_lines(base, MAX_GUTTER_DIFF_LINES);
    let after = split_limited_lines(current, MAX_GUTTER_DIFF_LINES);
    let (head, tail) = common_line_edges(&before, &after);
    let m = before.len() - head - tail;
    let n = after.len() - head - tail;
    if m == 0 && n == 0 {
        return Vec::new();
    }
    if m > MAX_LCS_SPAN || n > MAX_LCS_SPAN {
        let mut out = Vec::with_capacity(9);
        push_block_diff(&mut out, head as u32, m as u32, n as u32);
        return out;
    }
    emit_anchored_diff(&before, &after, head, m, n)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identical_and_empty_buffers() {
        assert_eq!(gutter_diff("", ""), Vec::<u32>::new());
        assert_eq!(gutter_diff("a\nb\nc\n", "a\nb\nc\n"), Vec::<u32>::new());
    }

    #[test]
    fn single_insert_modify_delete_and_crlf() {
        assert_eq!(gutter_diff("a\nc\n", "a\nb\nc\n"), vec![1, 2, KIND_ADDED]);
        assert_eq!(gutter_diff("a\nb\nc\n", "a\nB\nc\n"), vec![1, 2, KIND_MODIFIED]);
        assert_eq!(gutter_diff("a\nb\nc\n", "a\nc\n"), vec![1, 1, KIND_DELETED]);
        assert_eq!(gutter_diff("a\r\nb\r\nc", "a\r\nX\r\nc"), vec![1, 2, KIND_MODIFIED]);
    }

    #[test]
    fn mixed_replace_add_and_delete_blocks() {
        // 1 removed, 3 added -> 1 modified [1,2), 2 added [2,4)
        assert_eq!(
            gutter_diff("h\nold\nt", "h\nm1\na1\na2\nt"),
            vec![1, 2, KIND_MODIFIED, 2, 4, KIND_ADDED]
        );
        // 3 removed, 1 added -> 1 modified [1,2), 1 deleted [2,2)
        assert_eq!(
            gutter_diff("h\nr1\nr2\nr3\nt", "h\nm1\nt"),
            vec![1, 2, KIND_MODIFIED, 2, 2, KIND_DELETED]
        );
    }

    #[test]
    fn multi_hunk_unicode_and_trailing_newline() {
        assert_eq!(
            gutter_diff("l1\nl2\nl3\nl4\nl5", "L1\nl2\nl3\nl4\nL5"),
            vec![0, 1, KIND_MODIFIED, 4, 5, KIND_MODIFIED]
        );
        assert_eq!(
            gutter_diff("你好\n🚀\nend", "你好\n🎉\nextra\nend"),
            vec![1, 2, KIND_MODIFIED, 2, 3, KIND_ADDED]
        );
        // Trailing newline added: ["a"] -> ["a", ""]
        assert_eq!(gutter_diff("a", "a\n"), vec![1, 2, KIND_ADDED]);
        // Trailing newline removed: ["a", ""] -> ["a"]
        assert_eq!(gutter_diff("a\n", "a"), vec![1, 1, KIND_DELETED]);
    }

    #[test]
    fn fallback_over_400_and_line_cap_over_3000() {
        let base: Vec<String> = (0..450).map(|i| format!("old-{i}")).collect();
        let edited: Vec<String> = (0..450).map(|i| format!("new-{i}")).collect();
        assert_eq!(
            gutter_diff(&base.join("\n"), &edited.join("\n")),
            vec![0, 450, KIND_MODIFIED]
        );

        let long_a: Vec<String> = (0..3200).map(|i| format!("line-{i}")).collect();
        let mut long_b = long_a.clone();
        long_b[3100] = "changed-past-3000".to_owned();
        assert_eq!(
            gutter_diff(&long_a.join("\n"), &long_b.join("\n")),
            Vec::<u32>::new()
        );
    }
}
