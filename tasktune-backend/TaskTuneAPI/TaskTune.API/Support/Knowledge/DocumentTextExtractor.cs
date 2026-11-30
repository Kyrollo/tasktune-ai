using System.IO.Compression;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using Microsoft.Extensions.Configuration;

namespace TaskTune.API.Support.Knowledge;

public sealed record ExtractedDocumentPage(string PageLabel, string Text);

public sealed record ExtractedChunk(int ChunkIndex, string PageLabel, string Content, int TokenCount);

public sealed class DocumentTextExtractor
{
    private readonly IHttpClientFactory _httpClientFactory;
    private readonly IConfiguration _configuration;

    public DocumentTextExtractor(IHttpClientFactory httpClientFactory, IConfiguration configuration)
    {
        _httpClientFactory = httpClientFactory;
        _configuration = configuration;
    }

    public async Task<IReadOnlyList<ExtractedDocumentPage>> ExtractPagesAsync(
        string extension,
        ReadOnlyMemory<byte> bytes,
        CancellationToken cancellationToken = default)
    {
        var ext = extension.ToLowerInvariant();
        if (ext is ".docx" or ".xlsx" or ".pptx")
        {
            var archiveError = KnowledgeBlobStorageService.ValidateOfficeArchiveExpansion(bytes);
            if (archiveError != null)
                throw new InvalidDataException(archiveError);
        }

        return ext switch
        {
            ".docx" => ExtractDocx(bytes),
            ".xlsx" => ExtractXlsx(bytes),
            ".pptx" => ExtractPptx(bytes),
            ".pdf" => await ExtractPdfAsync(bytes, cancellationToken),
            _ => ExtractPlainText(bytes),
        };
    }

    public static IReadOnlyList<ExtractedChunk> ChunkPages(
        IReadOnlyList<ExtractedDocumentPage> pages,
        int targetChars = 2400,
        int overlapChars = 350)
    {
        var chunks = new List<ExtractedChunk>();
        var chunkIdx = 0;

        foreach (var page in pages)
        {
            var text = NormalizeWhitespace(page.Text);
            if (string.IsNullOrWhiteSpace(text))
                continue;

            var start = 0;
            while (start < text.Length)
            {
                var length = Math.Min(targetChars, text.Length - start);
                var slice = text.Substring(start, length);

                if (start + length < text.Length && length == targetChars)
                {
                    var lastSpace = slice.LastIndexOfAny(['\n', '.', '!', '?', ' ']);
                    if (lastSpace > targetChars / 2)
                    {
                        length = lastSpace + 1;
                        slice = text.Substring(start, length);
                    }
                }

                var trimmed = slice.Trim();
                if (!string.IsNullOrWhiteSpace(trimmed))
                {
                    chunks.Add(new ExtractedChunk(
                        chunkIdx++,
                        page.PageLabel,
                        trimmed,
                        EstimateTokenCount(trimmed)));
                }

                if (start + length >= text.Length)
                    break;

                start += Math.Max(200, length - overlapChars);
            }
        }

        return chunks;
    }

    private static IReadOnlyList<ExtractedDocumentPage> ExtractPlainText(ReadOnlyMemory<byte> bytes)
    {
        var raw = Encoding.UTF8.GetString(bytes.Span);
        var normalized = NormalizeWhitespace(raw);
        if (string.IsNullOrWhiteSpace(normalized))
            return [];

        var pages = new List<ExtractedDocumentPage>();
        const int sectionChars = 2400;
        var index = 0;
        var sectionNum = 1;
        while (index < normalized.Length)
        {
            var len = Math.Min(sectionChars, normalized.Length - index);
            pages.Add(new ExtractedDocumentPage($"Section {sectionNum++}", normalized.Substring(index, len)));
            index += len;
        }
        return pages;
    }

    private static IReadOnlyList<ExtractedDocumentPage> ExtractDocx(ReadOnlyMemory<byte> bytes)
    {
        using var ms = new MemoryStream(bytes.ToArray(), writable: false);
        using var archive = new ZipArchive(ms, ZipArchiveMode.Read);
        var entry = archive.GetEntry("word/document.xml");
        if (entry == null) return [];

        using var stream = entry.Open();
        var doc = XDocument.Load(stream);
        XNamespace w = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
        var paragraphs = doc.Descendants(w + "p")
            .Select(p => string.Concat(p.Descendants(w + "t").Select(t => t.Value)).Trim())
            .Where(line => !string.IsNullOrWhiteSpace(line))
            .ToList();

        if (paragraphs.Count == 0) return [];

        var pages = new List<ExtractedDocumentPage>();
        var sb = new StringBuilder();
        var section = 1;
        foreach (var para in paragraphs)
        {
            if (sb.Length + para.Length > 2400 && sb.Length > 0)
            {
                pages.Add(new ExtractedDocumentPage($"Section {section++}", sb.ToString()));
                sb.Clear();
            }
            sb.AppendLine(para);
        }
        if (sb.Length > 0)
            pages.Add(new ExtractedDocumentPage($"Section {section}", sb.ToString()));
        return pages;
    }

    private static IReadOnlyList<ExtractedDocumentPage> ExtractXlsx(ReadOnlyMemory<byte> bytes)
    {
        using var ms = new MemoryStream(bytes.ToArray(), writable: false);
        using var archive = new ZipArchive(ms, ZipArchiveMode.Read);

        var sharedStrings = new List<string>();
        var sstEntry = archive.GetEntry("xl/sharedStrings.xml");
        if (sstEntry != null)
        {
            using var sstStream = sstEntry.Open();
            var sstDoc = XDocument.Load(sstStream);
            XNamespace ss = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
            foreach (var si in sstDoc.Descendants(ss + "si"))
            {
                sharedStrings.Add(string.Concat(si.Descendants(ss + "t").Select(t => t.Value)));
            }
        }

        var sheetNames = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var workbookEntry = archive.GetEntry("xl/workbook.xml");
        if (workbookEntry != null)
        {
            using var wbStream = workbookEntry.Open();
            var wbDoc = XDocument.Load(wbStream);
            XNamespace ss = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
            var idx = 1;
            foreach (var sheet in wbDoc.Descendants(ss + "sheet"))
            {
                var name = sheet.Attribute("name")?.Value?.Trim();
                if (!string.IsNullOrWhiteSpace(name))
                    sheetNames[$"sheet{idx}.xml"] = name;
                idx++;
            }
        }

        var sheetEntries = archive.Entries
            .Where(e => e.FullName.StartsWith("xl/worksheets/sheet", StringComparison.OrdinalIgnoreCase) &&
                        e.FullName.EndsWith(".xml", StringComparison.OrdinalIgnoreCase))
            .OrderBy(e => e.FullName, StringComparer.OrdinalIgnoreCase)
            .ToList();

        var pages = new List<ExtractedDocumentPage>();
        XNamespace xNs = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
        foreach (var sheetEntry in sheetEntries)
        {
            using var stream = sheetEntry.Open();
            var doc = XDocument.Load(stream);
            var rows = new List<string>();
            foreach (var row in doc.Descendants(xNs + "row"))
            {
                var vals = new List<string>();
                foreach (var cell in row.Elements(xNs + "c"))
                {
                    var type = cell.Attribute("t")?.Value;
                    var rawVal = cell.Element(xNs + "v")?.Value ?? string.Concat(cell.Descendants(xNs + "t").Select(t => t.Value));
                    if (string.IsNullOrWhiteSpace(rawVal)) continue;

                    if (type == "s" && int.TryParse(rawVal, out var idx) && idx >= 0 && idx < sharedStrings.Count)
                        vals.Add(sharedStrings[idx]);
                    else
                        vals.Add(rawVal);
                }
                if (vals.Count > 0)
                    rows.Add(string.Join(" | ", vals));
            }
            if (rows.Count > 0)
            {
                var fileKey = Path.GetFileName(sheetEntry.FullName);
                var label = sheetNames.TryGetValue(fileKey, out var friendly) ? $"Sheet: {friendly}" : Path.GetFileNameWithoutExtension(fileKey);
                pages.Add(new ExtractedDocumentPage(label, string.Join("\n", rows)));
            }
        }

        return pages;
    }

    private static IReadOnlyList<ExtractedDocumentPage> ExtractPptx(ReadOnlyMemory<byte> bytes)
    {
        using var ms = new MemoryStream(bytes.ToArray(), writable: false);
        using var archive = new ZipArchive(ms, ZipArchiveMode.Read);
        XNamespace a = "http://schemas.openxmlformats.org/drawingml/2006/main";

        var slides = archive.Entries
            .Where(e => e.FullName.StartsWith("ppt/slides/slide", StringComparison.OrdinalIgnoreCase) &&
                        e.FullName.EndsWith(".xml", StringComparison.OrdinalIgnoreCase))
            .Select(e =>
            {
                var match = Regex.Match(e.Name, @"slide(\d+)\.xml", RegexOptions.IgnoreCase);
                var num = match.Success && int.TryParse(match.Groups[1].Value, out var n) ? n : 9999;
                return (Entry: e, SlideNum: num);
            })
            .OrderBy(item => item.SlideNum)
            .ToList();

        var pages = new List<ExtractedDocumentPage>();
        foreach (var (entry, slideNum) in slides)
        {
            using var stream = entry.Open();
            var doc = XDocument.Load(stream);
            var lines = doc.Descendants(a + "p")
                .Select(p => string.Concat(p.Descendants(a + "t").Select(t => t.Value)).Trim())
                .Where(line => !string.IsNullOrWhiteSpace(line))
                .ToList();
            if (lines.Count > 0)
            {
                pages.Add(new ExtractedDocumentPage($"Slide {slideNum}", string.Join("\n", lines)));
            }
        }
        return pages;
    }

    private async Task<IReadOnlyList<ExtractedDocumentPage>> ExtractPdfAsync(
        ReadOnlyMemory<byte> bytes,
        CancellationToken cancellationToken)
    {
        // Primary path: delegate to agent1_chatbot's pypdf extractor when reachable.
        try
        {
            var baseUrl = AgentServiceSecurity.ResolveBaseUrl(_configuration, "chat_assistant");
            var extractUrl = $"{baseUrl}/api/extract-pdf";
            var client = _httpClientFactory.CreateClient("AgentClient");
            client.Timeout = TimeSpan.FromSeconds(25);
            if (AgentServiceSecurity.TryConfigure(client, _configuration, extractUrl))
            {
                using var res = await client.PostAsJsonAsync(extractUrl, new
                {
                    pdf_base64 = Convert.ToBase64String(bytes.Span)
                }, cancellationToken);

                if (res.IsSuccessStatusCode)
                {
                    using var doc = JsonDocument.Parse(await res.Content.ReadAsStringAsync(cancellationToken));
                    if (doc.RootElement.TryGetProperty("pages", out var pagesArr) && pagesArr.ValueKind == JsonValueKind.Array)
                    {
                        var extracted = new List<ExtractedDocumentPage>();
                        foreach (var item in pagesArr.EnumerateArray())
                        {
                            var label = item.TryGetProperty("page_label", out var lbl) ? lbl.GetString() ?? "Page" : "Page";
                            var txt = item.TryGetProperty("text", out var txtEl) ? txtEl.GetString() ?? string.Empty : string.Empty;
                            if (!string.IsNullOrWhiteSpace(txt))
                                extracted.Add(new ExtractedDocumentPage(label, txt));
                        }
                        if (extracted.Count > 0)
                            return extracted;
                    }
                }
            }
        }
        catch
        {
            // Fall through to managed C# PDF text fallback.
        }

        return ExtractPdfManagedFallback(bytes.Span);
    }

    /// <summary>
    /// Extracts literal PDF text operators `(text) Tj` / `TJ` directly from uncompressed or FlateDecode streams
    /// when the external Python pypdf service is unavailable (e.g. isolated unit tests).
    /// </summary>
    public static IReadOnlyList<ExtractedDocumentPage> ExtractPdfManagedFallback(ReadOnlySpan<byte> pdfBytes)
    {
        var latin1 = Encoding.Latin1.GetString(pdfBytes);
        var sb = new StringBuilder();

        foreach (Match streamMatch in Regex.Matches(latin1, @"stream\r?\n(.*?)\r?\n?endstream", RegexOptions.Singleline))
        {
            var rawSlice = streamMatch.Groups[1].Value;
            var rawData = Encoding.Latin1.GetBytes(rawSlice);
            string decoded;
            if (rawData.Length >= 2 && rawData[0] == 0x78)
            {
                try
                {
                    using var input = new MemoryStream(rawData);
                    using var zlib = new ZLibStream(input, CompressionMode.Decompress);
                    using var output = new MemoryStream();
                    zlib.CopyTo(output);
                    decoded = Encoding.Latin1.GetString(output.ToArray());
                }
                catch
                {
                    decoded = rawSlice;
                }
            }
            else
            {
                decoded = rawSlice;
            }

            AppendPdfLiteralStrings(decoded, sb);
        }

        if (sb.Length == 0)
        {
            AppendPdfLiteralStrings(latin1, sb);
        }

        var text = NormalizeWhitespace(sb.ToString());
        return string.IsNullOrWhiteSpace(text)
            ? []
            : [new ExtractedDocumentPage("Page 1", text)];
    }

    private static void AppendPdfLiteralStrings(string contentStream, StringBuilder target)
    {
        foreach (Match m in Regex.Matches(contentStream, @"\(((?:\\.|[^\\)]){2,})\)\s*(?:Tj|'|""|(?:-?\d+(?:\.\d+)?\s*)?\(|\])"))
        {
            var unescaped = m.Groups[1].Value
                .Replace("\\(", "(")
                .Replace("\\)", ")")
                .Replace("\\\\", "\\")
                .Replace("\\n", "\n")
                .Replace("\\r", " ");
            target.Append(unescaped).Append(' ');
        }
    }

    private static string NormalizeWhitespace(string input)
    {
        if (string.IsNullOrWhiteSpace(input)) return string.Empty;
        var lines = input.Replace("\r\n", "\n").Split('\n')
            .Select(line => Regex.Replace(line.Trim(), @"\s{2,}", " "))
            .Where(line => line.Length > 0);
        return string.Join("\n", lines);
    }

    private static int EstimateTokenCount(string text) =>
        Math.Max(1, (int)Math.Ceiling(text.Length / 4.0));
}
