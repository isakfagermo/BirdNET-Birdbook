import { describe, expect, it } from "vitest";
import { HLS_FILE_PATTERN, rewritePlaylist } from "../../src/services/live.js";

const UPSTREAM = `#EXTM3U
#EXT-X-VERSION:7
#EXT-X-INDEPENDENT-SEGMENTS
#EXT-X-TARGETDURATION:2
#EXT-X-MEDIA-SEQUENCE:118
#EXT-X-MAP:URI="init.mp4"
#EXT-X-PROGRAM-DATE-TIME:2026-12-21T10:19:02.123Z
#EXTINF:1.984000,
segment118.m4s
#EXT-X-DISCONTINUITY
#EXT-X-PROGRAM-DATE-TIME:2026-12-21T10:19:04.107Z
#EXTINF:1.984000,
segment119.m4s
`;

describe("services/live rewritePlaylist", () => {
  it("points every URI at the companion's segment route", () => {
    const out = rewritePlaylist(UPSTREAM);
    expect(out).toBe(
      [
        "#EXTM3U",
        "#EXT-X-VERSION:7",
        "#EXT-X-INDEPENDENT-SEGMENTS",
        "#EXT-X-TARGETDURATION:2",
        "#EXT-X-MEDIA-SEQUENCE:118",
        '#EXT-X-MAP:URI="segments/init.mp4"',
        "#EXT-X-PROGRAM-DATE-TIME:2026-12-21T10:19:02.123Z",
        "#EXTINF:1.984000,",
        "segments/segment118.m4s",
        "#EXT-X-DISCONTINUITY",
        "#EXT-X-PROGRAM-DATE-TIME:2026-12-21T10:19:04.107Z",
        "#EXTINF:1.984000,",
        "segments/segment119.m4s",
        "",
      ].join("\n"),
    );
  });

  it("handles CRLF and blank lines", () => {
    expect(rewritePlaylist(UPSTREAM.replace(/\n/g, "\r\n\r\n"))).toBe(rewritePlaylist(UPSTREAM));
  });

  it("drops absolute, traversal and token URIs together with their EXTINF", () => {
    const evil = `#EXTM3U
#EXT-X-TARGETDURATION:2
#EXTINF:2,
https://evil.example/segment1.m4s
#EXTINF:2,
../t/0123456789abcdef0123456789abcdef/segment2.m4s
#EXTINF:2,
/api/v2/streams/hls/t/0123456789abcdef/segment3.m4s
#EXTINF:2,
segment4.m4s?token=abc
#EXTINF:2,
segment05.m4s
#EXTINF:2,
segment6.m4s
`;
    const out = rewritePlaylist(evil);
    expect(out).toBe("#EXTM3U\n#EXT-X-TARGETDURATION:2\n#EXTINF:2,\nsegments/segment6.m4s\n");
  });

  it("drops unknown or dangerous tags", () => {
    const tags = `#EXTM3U
#EXT-X-KEY:METHOD=AES-128,URI="https://evil.example/key"
#EXT-X-SESSION-DATA:DATA-ID="x",URI="https://evil.example/x.json"
#EXT-X-STREAM-INF:BANDWIDTH=1
#EXT-X-MAP:URI="https://evil.example/init.mp4"
#EXT-X-MAP:URI="../init.mp4"
#EXT-X-DATERANGE:ID="a",START-DATE="2026-01-01T00:00:00Z",X-COM-URL="javascript:alert(1)"
#EXT-X-PROGRAM-DATE-TIME:${"9".repeat(300)}
#EXTINF:2,
segment1.m4s
#EXT-X-ENDLIST
`;
    const out = rewritePlaylist(tags);
    expect(out).toBe("#EXTM3U\n#EXTINF:2,\nsegments/segment1.m4s\n#EXT-X-ENDLIST\n");
    expect(out).not.toMatch(/evil|KEY|SESSION|STREAM-INF|DATERANGE|javascript/);
  });

  it("the file allow-list accepts only canonical init/segment names", () => {
    for (const ok of ["init.mp4", "segment0.m4s", "segment1.m4s", "segment1234567890123456789.m4s"]) expect(HLS_FILE_PATTERN.test(ok), ok).toBe(true);
    for (const bad of ["segment00.m4s", "segment01.m4s", "segment-1.m4s", "segment1.ts", "playlist.m3u8", "../init.mp4", "init.mp4\n", "segment12345678901234567890.m4s", "Segment1.m4s", ""]) {
      expect(HLS_FILE_PATTERN.test(bad), JSON.stringify(bad)).toBe(false);
    }
  });
});
