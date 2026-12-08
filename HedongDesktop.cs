using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;

namespace HedongDesktop
{
    class EmbeddedStaticServer
    {
        private readonly string _rootDir;
        private readonly string _savesDir;
        private readonly string _bridgeDir;
        private readonly int? _explicitPort;
        private TcpListener _listener;
        private volatile bool _running;
        private Thread _acceptThread;
        private static readonly int[] PreferredPorts = new int[] { 48615, 48616, 48617, 48618, 48619 };

        private static readonly Dictionary<string, string> MimeTypes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
        {
            { ".html", "text/html; charset=utf-8" },
            { ".htm",  "text/html; charset=utf-8" },
            { ".css",  "text/css; charset=utf-8" },
            { ".js",   "application/javascript; charset=utf-8" },
            { ".json", "application/json; charset=utf-8" },
            { ".png",  "image/png" },
            { ".webp", "image/webp" },
            { ".jpg",  "image/jpeg" },
            { ".ico",  "image/x-icon" },
            { ".svg",  "image/svg+xml" },
            { ".wav",  "audio/wav" },
            { ".mp3",  "audio/mpeg" },
            { ".mp4",  "video/mp4" },
            { ".ogg",  "audio/ogg" }
        };

        public int Port { get; private set; }
        public string SavesDir { get { return _savesDir; } }

        public EmbeddedStaticServer(string rootDir, string savesDir, int? explicitPort = null)
        {
            _rootDir = Path.GetFullPath(rootDir);
            _savesDir = Path.GetFullPath(savesDir);
            _bridgeDir = Path.Combine(Path.GetDirectoryName(_savesDir) ?? _rootDir, "bridge");
            Directory.CreateDirectory(_savesDir);
            Directory.CreateDirectory(_bridgeDir);
            _explicitPort = explicitPort;
        }

        public void Start()
        {
            if (_explicitPort.HasValue && _explicitPort.Value > 0)
            {
                _listener = new TcpListener(IPAddress.Loopback, _explicitPort.Value);
                _listener.Start();
            }
            else
            {
                bool bound = false;
                foreach (int candPort in PreferredPorts)
                {
                    TcpListener probe = null;
                    try
                    {
                        probe = new TcpListener(IPAddress.Loopback, candPort);
                        probe.Start();
                        _listener = probe;
                        bound = true;
                        break;
                    }
                    catch (SocketException)
                    {
                        try { if (probe != null) probe.Stop(); } catch { }
                    }
                }
                if (!bound)
                {
                    Console.Error.WriteLine("[WARN] Fixed ports 48615-48619 occupied; falling back to dynamic port (disk saves remain active in " + _savesDir + ").");
                    _listener = new TcpListener(IPAddress.Loopback, 0);
                    _listener.Start();
                }
            }
            Port = ((IPEndPoint)_listener.LocalEndpoint).Port;
            _running = true;
            _acceptThread = new Thread(AcceptLoop);
            _acceptThread.IsBackground = true;
            _acceptThread.Start();
        }

        public void Stop()
        {
            _running = false;
            try { if (_listener != null) _listener.Stop(); } catch { }
        }

        private void AcceptLoop()
        {
            while (_running)
            {
                try
                {
                    TcpClient client = _listener.AcceptTcpClient();
                    ThreadPool.QueueUserWorkItem(HandleClient, client);
                }
                catch
                {
                    if (!_running) break;
                }
            }
        }

        private static bool IsValidStorageKey(string key)
        {
            if (string.IsNullOrEmpty(key) || key.Length > 64) return false;
            foreach (char ch in key)
            {
                bool ok = (ch >= 'a' && ch <= 'z')
                    || (ch >= 'A' && ch <= 'Z')
                    || (ch >= '0' && ch <= '9')
                    || ch == '_' || ch == '-';
                if (!ok) return false;
            }
            return true;
        }

        private static int FindHeaderEnd(byte[] buf, int len)
        {
            for (int i = 0; i <= len - 4; i++)
            {
                if (buf[i] == 13 && buf[i + 1] == 10 && buf[i + 2] == 13 && buf[i + 3] == 10)
                {
                    return i;
                }
            }
            return -1;
        }

        private void HandleStorageRequest(NetworkStream stream, string method, string subRoute, byte[] bodyBytes, bool noContentIfMissing)
        {
            if (string.Equals(subRoute, "ping", StringComparison.Ordinal))
            {
                byte[] okBytes = Encoding.UTF8.GetBytes(string.Format("{{\"ok\":true,\"mode\":\"desktop_disk\",\"emptySaveStatus\":204,\"port\":{0}}}", Port));
                WriteHeaders(stream, "200 OK", "application/json; charset=utf-8", okBytes.Length, null);
                stream.Write(okBytes, 0, okBytes.Length);
                return;
            }

            if (!IsValidStorageKey(subRoute))
            {
                byte[] bad = Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"invalid_key\"}");
                WriteHeaders(stream, "400 Bad Request", "application/json; charset=utf-8", bad.Length, null);
                stream.Write(bad, 0, bad.Length);
                return;
            }

            string targetPath = Path.Combine(_savesDir, subRoute + ".json");
            if (string.Equals(method, "GET", StringComparison.OrdinalIgnoreCase))
            {
                if (!File.Exists(targetPath))
                {
                    if (noContentIfMissing)
                    {
                        WriteHeaders(stream, "204 No Content", "application/json; charset=utf-8", 0, null);
                        return;
                    }
                    byte[] nf = Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"not_found\"}");
                    WriteHeaders(stream, "404 Not Found", "application/json; charset=utf-8", nf.Length, null);
                    stream.Write(nf, 0, nf.Length);
                    return;
                }
                byte[] content = File.ReadAllBytes(targetPath);
                WriteHeaders(stream, "200 OK", "application/json; charset=utf-8", content.Length, null);
                stream.Write(content, 0, content.Length);
                return;
            }

            if (string.Equals(method, "POST", StringComparison.OrdinalIgnoreCase) || string.Equals(method, "PUT", StringComparison.OrdinalIgnoreCase))
            {
                Directory.CreateDirectory(_savesDir);
                string tmpPath = targetPath + ".tmp";
                File.WriteAllBytes(tmpPath, bodyBytes ?? new byte[0]);
                File.Copy(tmpPath, targetPath, true);
                try { File.Delete(tmpPath); } catch { }
                byte[] ok = Encoding.UTF8.GetBytes("{\"ok\":true}");
                WriteHeaders(stream, "200 OK", "application/json; charset=utf-8", ok.Length, null);
                stream.Write(ok, 0, ok.Length);
                return;
            }

            if (string.Equals(method, "DELETE", StringComparison.OrdinalIgnoreCase))
            {
                if (File.Exists(targetPath))
                {
                    File.Delete(targetPath);
                }
                byte[] ok = Encoding.UTF8.GetBytes("{\"ok\":true}");
                WriteHeaders(stream, "200 OK", "application/json; charset=utf-8", ok.Length, null);
                stream.Write(ok, 0, ok.Length);
                return;
            }

            byte[] mna = Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"method_not_allowed\"}");
            WriteHeaders(stream, "405 Method Not Allowed", "application/json; charset=utf-8", mna.Length, null);
            stream.Write(mna, 0, mna.Length);
        }

        private void HandleBridgeRequest(NetworkStream stream, string method, string subRoute, byte[] bodyBytes)
        {
            string key = (subRoute ?? "").Trim().ToLowerInvariant();
            if (key == "ping")
            {
                string escapedDir = _bridgeDir.Replace("\\", "\\\\").Replace("\"", "\\\"");
                byte[] okBytes = Encoding.UTF8.GetBytes(string.Format("{{\"ok\":true,\"protocol\":\"hedong_external_bridge_v1\",\"bridgeDir\":\"{0}\",\"port\":{1}}}", escapedDir, Port));
                WriteHeaders(stream, "200 OK", "application/json; charset=utf-8", okBytes.Length, null);
                stream.Write(okBytes, 0, okBytes.Length);
                return;
            }
            if (key != "state" && key != "command" && key != "receipt" && key != "presence" && key != "control")
            {
                byte[] bad = Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"invalid_bridge_channel\"}");
                WriteHeaders(stream, "400 Bad Request", "application/json; charset=utf-8", bad.Length, null);
                stream.Write(bad, 0, bad.Length);
                return;
            }
            Directory.CreateDirectory(_bridgeDir);
            string targetPath = Path.Combine(_bridgeDir, key + ".json");
            if (string.Equals(method, "GET", StringComparison.OrdinalIgnoreCase))
            {
                if (!File.Exists(targetPath))
                {
                    WriteHeaders(stream, "204 No Content", "application/json; charset=utf-8", 0, null);
                    return;
                }
                byte[] content = File.ReadAllBytes(targetPath);
                WriteHeaders(stream, "200 OK", "application/json; charset=utf-8", content.Length, null);
                stream.Write(content, 0, content.Length);
                return;
            }
            if (string.Equals(method, "POST", StringComparison.OrdinalIgnoreCase) || string.Equals(method, "PUT", StringComparison.OrdinalIgnoreCase))
            {
                string tmpPath = targetPath + ".tmp";
                File.WriteAllBytes(tmpPath, bodyBytes ?? new byte[0]);
                File.Copy(tmpPath, targetPath, true);
                try { File.Delete(tmpPath); } catch { }
                byte[] ok = Encoding.UTF8.GetBytes("{\"ok\":true}");
                WriteHeaders(stream, "200 OK", "application/json; charset=utf-8", ok.Length, null);
                stream.Write(ok, 0, ok.Length);
                return;
            }
            if (string.Equals(method, "DELETE", StringComparison.OrdinalIgnoreCase))
            {
                if (File.Exists(targetPath))
                {
                    try { File.Delete(targetPath); } catch { }
                }
                byte[] ok = Encoding.UTF8.GetBytes("{\"ok\":true}");
                WriteHeaders(stream, "200 OK", "application/json; charset=utf-8", ok.Length, null);
                stream.Write(ok, 0, ok.Length);
                return;
            }
            byte[] mna = Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"method_not_allowed\"}");
            WriteHeaders(stream, "405 Method Not Allowed", "application/json; charset=utf-8", mna.Length, null);
            stream.Write(mna, 0, mna.Length);
        }

        private static bool IsPrivateOrLoopbackHost(string host)
        {
            if (string.IsNullOrEmpty(host)) return false;
            string h = host.Trim().ToLowerInvariant();
            if (h == "localhost" || h == "127.0.0.1" || h == "::1" || h == "[::1]") return true;
            IPAddress ip;
            if (IPAddress.TryParse(h, out ip) && ip.AddressFamily == AddressFamily.InterNetwork)
            {
                byte[] b = ip.GetAddressBytes();
                if (b[0] == 127 || b[0] == 10) return true;
                if (b[0] == 192 && b[1] == 168) return true;
                if (b[0] == 172 && b[1] >= 16 && b[1] <= 31) return true;
            }
            return false;
        }

        private void HandleLlmProxyRequest(NetworkStream stream, string targetUrl, string targetMethod, string authHeader, string contentType, byte[] bodyBytes)
        {
            try
            {
                ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | SecurityProtocolType.Tls;
            }
            catch { }

            Uri uri;
            if (string.IsNullOrEmpty(targetUrl) || !Uri.TryCreate(targetUrl, UriKind.Absolute, out uri))
            {
                byte[] err = Encoding.UTF8.GetBytes("{\"error\":\"invalid_target_url\"}");
                WriteHeaders(stream, "400 Bad Request", "application/json; charset=utf-8", err.Length, null);
                stream.Write(err, 0, err.Length);
                return;
            }
            bool allowed = string.Equals(uri.Scheme, "https", StringComparison.OrdinalIgnoreCase)
                || (string.Equals(uri.Scheme, "http", StringComparison.OrdinalIgnoreCase) && IsPrivateOrLoopbackHost(uri.Host));
            if (!allowed)
            {
                byte[] err = Encoding.UTF8.GetBytes("{\"error\":\"disallowed_target_scheme\"}");
                WriteHeaders(stream, "403 Forbidden", "application/json; charset=utf-8", err.Length, null);
                stream.Write(err, 0, err.Length);
                return;
            }
            string verb = string.Equals(targetMethod, "GET", StringComparison.OrdinalIgnoreCase) ? "GET" : "POST";
            try
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(uri);
                req.Method = verb;
                req.Timeout = 45000;
                req.ReadWriteTimeout = 45000;
                req.AllowAutoRedirect = false;
                if (IsPrivateOrLoopbackHost(uri.Host)) req.Proxy = null;
                if (!string.IsNullOrEmpty(authHeader)) req.Headers["Authorization"] = authHeader;
                if (verb == "POST")
                {
                    req.ContentType = string.IsNullOrEmpty(contentType) ? "application/json" : contentType;
                    byte[] payload = bodyBytes ?? new byte[0];
                    req.ContentLength = payload.Length;
                    using (Stream reqStream = req.GetRequestStream())
                    {
                        if (payload.Length > 0) reqStream.Write(payload, 0, payload.Length);
                    }
                }

                HttpWebResponse resp = null;
                try
                {
                    resp = (HttpWebResponse)req.GetResponse();
                }
                catch (WebException wex)
                {
                    resp = wex.Response as HttpWebResponse;
                    if (resp == null)
                    {
                        string msg = (wex.Message ?? "upstream_unreachable").Replace("\"", "'");
                        byte[] err = Encoding.UTF8.GetBytes("{\"error\":\"" + msg + "\"}");
                        WriteHeaders(stream, "502 Bad Gateway", "application/json; charset=utf-8", err.Length, null);
                        stream.Write(err, 0, err.Length);
                        return;
                    }
                }
                using (resp)
                using (Stream rs = resp.GetResponseStream())
                using (MemoryStream ms = new MemoryStream())
                {
                    if (rs != null)
                    {
                        byte[] buf = new byte[16384];
                        int n;
                        while ((n = rs.Read(buf, 0, buf.Length)) > 0) ms.Write(buf, 0, n);
                    }
                    byte[] outBytes = ms.ToArray();
                    string statusLine = string.Format("{0} {1}", (int)resp.StatusCode, resp.StatusDescription ?? "OK");
                    string respType = string.IsNullOrEmpty(resp.ContentType) ? "application/json; charset=utf-8" : resp.ContentType;
                    WriteHeaders(stream, statusLine, respType, outBytes.Length, null);
                    if (outBytes.Length > 0) stream.Write(outBytes, 0, outBytes.Length);
                }
            }
            catch (Exception ex)
            {
                string msg = (ex.Message ?? "proxy_error").Replace("\"", "'");
                byte[] err = Encoding.UTF8.GetBytes("{\"error\":\"" + msg + "\"}");
                WriteHeaders(stream, "502 Bad Gateway", "application/json; charset=utf-8", err.Length, null);
                stream.Write(err, 0, err.Length);
            }
        }

        private void HandleClient(object state)
        {
            TcpClient client = (TcpClient)state;
            try
            {
                using (client)
                using (NetworkStream stream = client.GetStream())
                {
                    client.ReceiveTimeout = 5000;
                    byte[] readBuf = new byte[8192];
                    byte[] rawHeaderData;
                    int headerEndIdx = -1;
                    using (MemoryStream headerMs = new MemoryStream())
                    {
                        while (headerMs.Length < 65536)
                        {
                            int n = stream.Read(readBuf, 0, readBuf.Length);
                            if (n <= 0) break;
                            headerMs.Write(readBuf, 0, n);
                            byte[] cur = headerMs.ToArray();
                            headerEndIdx = FindHeaderEnd(cur, cur.Length);
                            if (headerEndIdx >= 0)
                            {
                                rawHeaderData = cur;
                                goto HeadersReady;
                            }
                        }
                        return;

                    HeadersReady:
                        string headerText = Encoding.ASCII.GetString(rawHeaderData, 0, headerEndIdx);
                        string[] lines = headerText.Split(new string[] { "\r\n" }, StringSplitOptions.None);
                        if (lines.Length == 0 || string.IsNullOrEmpty(lines[0])) return;

                        string rangeHeader = null;
                        string targetUrlHeader = null;
                        string targetMethodHeader = null;
                        string authHeader = null;
                        string contentTypeHeader = null;
                        int contentLength = 0;
                        for (int i = 1; i < lines.Length; i++)
                        {
                            string line = lines[i];
                            if (line.StartsWith("Range:", StringComparison.OrdinalIgnoreCase))
                            {
                                rangeHeader = line.Substring(6).Trim();
                            }
                            else if (line.StartsWith("Content-Length:", StringComparison.OrdinalIgnoreCase))
                            {
                                int parsedLen;
                                if (int.TryParse(line.Substring(15).Trim(), out parsedLen) && parsedLen > 0)
                                {
                                    contentLength = Math.Min(parsedLen, 32 * 1024 * 1024);
                                }
                            }
                            else if (line.StartsWith("X-Target-URL:", StringComparison.OrdinalIgnoreCase))
                            {
                                targetUrlHeader = line.Substring(13).Trim();
                            }
                            else if (line.StartsWith("X-Target-Method:", StringComparison.OrdinalIgnoreCase))
                            {
                                targetMethodHeader = line.Substring(16).Trim();
                            }
                            else if (line.StartsWith("Authorization:", StringComparison.OrdinalIgnoreCase))
                            {
                                authHeader = line.Substring(14).Trim();
                            }
                            else if (line.StartsWith("Content-Type:", StringComparison.OrdinalIgnoreCase))
                            {
                                contentTypeHeader = line.Substring(13).Trim();
                            }
                        }

                        string[] parts = lines[0].Split(' ');
                        if (parts.Length < 2) return;
                        string method = parts[0].Trim();
                        string rawUrl = parts[1];
                        int qIdx = rawUrl.IndexOf('?');
                        bool noContentIfMissing = qIdx >= 0 && rawUrl.Substring(qIdx + 1) == "empty=204";
                        if (qIdx >= 0) rawUrl = rawUrl.Substring(0, qIdx);
                        string rawPath = Uri.UnescapeDataString(rawUrl).TrimStart('/');

                        if (rawPath.StartsWith("api/bridge/", StringComparison.OrdinalIgnoreCase))
                        {
                            byte[] bodyBytes = new byte[contentLength];
                            int bodyOffset = headerEndIdx + 4;
                            int alreadyHave = Math.Min(contentLength, rawHeaderData.Length - bodyOffset);
                            if (alreadyHave > 0)
                            {
                                Buffer.BlockCopy(rawHeaderData, bodyOffset, bodyBytes, 0, alreadyHave);
                            }
                            int remainingBody = contentLength - alreadyHave;
                            int pos = alreadyHave;
                            while (remainingBody > 0)
                            {
                                int n = stream.Read(bodyBytes, pos, remainingBody);
                                if (n <= 0) break;
                                pos += n;
                                remainingBody -= n;
                            }
                            if (pos < contentLength)
                            {
                                byte[] trimmed = new byte[pos];
                                Buffer.BlockCopy(bodyBytes, 0, trimmed, 0, pos);
                                bodyBytes = trimmed;
                            }
                            string subRoute = rawPath.Substring("api/bridge/".Length);
                            HandleBridgeRequest(stream, method, subRoute, bodyBytes);
                            return;
                        }

                        if (string.Equals(rawPath, "api/llm-proxy", StringComparison.OrdinalIgnoreCase))
                        {
                            byte[] bodyBytes = new byte[contentLength];
                            int bodyOffset = headerEndIdx + 4;
                            int alreadyHave = Math.Min(contentLength, rawHeaderData.Length - bodyOffset);
                            if (alreadyHave > 0)
                            {
                                Buffer.BlockCopy(rawHeaderData, bodyOffset, bodyBytes, 0, alreadyHave);
                            }
                            int remainingBody = contentLength - alreadyHave;
                            int pos = alreadyHave;
                            while (remainingBody > 0)
                            {
                                int n = stream.Read(bodyBytes, pos, remainingBody);
                                if (n <= 0) break;
                                pos += n;
                                remainingBody -= n;
                            }
                            if (pos < contentLength)
                            {
                                byte[] trimmed = new byte[pos];
                                Buffer.BlockCopy(bodyBytes, 0, trimmed, 0, pos);
                                bodyBytes = trimmed;
                            }
                            HandleLlmProxyRequest(stream, targetUrlHeader, targetMethodHeader, authHeader, contentTypeHeader, bodyBytes);
                            return;
                        }

                        if (rawPath.StartsWith("api/storage/", StringComparison.OrdinalIgnoreCase))
                        {
                            byte[] bodyBytes = new byte[contentLength];
                            int bodyOffset = headerEndIdx + 4;
                            int alreadyHave = Math.Min(contentLength, rawHeaderData.Length - bodyOffset);
                            if (alreadyHave > 0)
                            {
                                Buffer.BlockCopy(rawHeaderData, bodyOffset, bodyBytes, 0, alreadyHave);
                            }
                            int remainingBody = contentLength - alreadyHave;
                            int pos = alreadyHave;
                            while (remainingBody > 0)
                            {
                                int n = stream.Read(bodyBytes, pos, remainingBody);
                                if (n <= 0) break;
                                pos += n;
                                remainingBody -= n;
                            }
                            if (pos < contentLength)
                            {
                                byte[] trimmed = new byte[pos];
                                Buffer.BlockCopy(bodyBytes, 0, trimmed, 0, pos);
                                bodyBytes = trimmed;
                            }
                            string subRoute = rawPath.Substring("api/storage/".Length);
                            HandleStorageRequest(stream, method, subRoute, bodyBytes, noContentIfMissing);
                            return;
                        }

                        if (string.IsNullOrEmpty(rawPath)) rawPath = "index.html";
                        string safePath = rawPath.Replace('/', Path.DirectorySeparatorChar);
                        string fullPath = Path.GetFullPath(Path.Combine(_rootDir, safePath));
                        if (!fullPath.StartsWith(_rootDir, StringComparison.OrdinalIgnoreCase) || !File.Exists(fullPath))
                        {
                            byte[] nf = Encoding.UTF8.GetBytes("404 Not Found");
                            WriteHeaders(stream, "404 Not Found", "text/plain", nf.Length, null);
                            stream.Write(nf, 0, nf.Length);
                            return;
                        }

                        FileInfo fi = new FileInfo(fullPath);
                        long fileLen = fi.Length;
                        string ext = Path.GetExtension(fullPath);
                        string mime = MimeTypes.ContainsKey(ext) ? MimeTypes[ext] : "application/octet-stream";

                        long start = 0;
                        long end = fileLen - 1;
                        bool isRange = false;

                        if (!string.IsNullOrEmpty(rangeHeader) && rangeHeader.StartsWith("bytes=", StringComparison.OrdinalIgnoreCase))
                        {
                            string[] rParts = rangeHeader.Substring(6).Split('-');
                            long parsedStart;
                            if (rParts.Length == 2 && long.TryParse(rParts[0], out parsedStart))
                            {
                                start = parsedStart;
                                long parsedEnd;
                                if (!string.IsNullOrEmpty(rParts[1]) && long.TryParse(rParts[1], out parsedEnd))
                                {
                                    end = Math.Min(end, parsedEnd);
                                }
                                if (start <= end && start >= 0 && end < fileLen)
                                {
                                    isRange = true;
                                }
                            }
                        }

                        long contentLen = end - start + 1;
                        string extra = isRange
                            ? string.Format("Content-Range: bytes {0}-{1}/{2}\r\nAccept-Ranges: bytes\r\n", start, end, fileLen)
                            : "Accept-Ranges: bytes\r\n";

                        WriteHeaders(stream, isRange ? "206 Partial Content" : "200 OK", mime, contentLen, extra);

                        byte[] buf = new byte[65536];
                        using (FileStream fs = new FileStream(fullPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite))
                        {
                            fs.Seek(start, SeekOrigin.Begin);
                            long remaining = contentLen;
                            while (remaining > 0)
                            {
                                int toRead = (int)Math.Min(buf.Length, remaining);
                                int read = fs.Read(buf, 0, toRead);
                                if (read <= 0) break;
                                stream.Write(buf, 0, read);
                                remaining -= read;
                            }
                        }
                    }
                }
            }
            catch
            {
            }
        }

        private static void WriteHeaders(NetworkStream stream, string status, string contentType, long contentLength, string extraHeaders)
        {
            StringBuilder sb = new StringBuilder();
            sb.AppendFormat("HTTP/1.1 {0}\r\n", status);
            sb.AppendFormat("Content-Type: {0}\r\n", contentType);
            sb.AppendFormat("Content-Length: {0}\r\n", contentLength);
            sb.Append("Cache-Control: no-cache\r\n");
            sb.Append("Connection: close\r\n");
            if (!string.IsNullOrEmpty(extraHeaders)) sb.Append(extraHeaders);
            sb.Append("\r\n");
            byte[] headerBytes = Encoding.ASCII.GetBytes(sb.ToString());
            stream.Write(headerBytes, 0, headerBytes.Length);
        }
    }

    class Program
    {
        private static string FindMvpWebDir()
        {
            string baseDir = AppDomain.CurrentDomain.BaseDirectory;
            string[] candidates = new string[]
            {
                Path.Combine(baseDir, "mvp_web"),
                Path.Combine(Environment.CurrentDirectory, "mvp_web"),
                Path.GetFullPath(Path.Combine(baseDir, "..", "mvp_web"))
            };
            foreach (string c in candidates)
            {
                if (File.Exists(Path.Combine(c, "index.html"))) return c;
            }
            return null;
        }

        private static string FindChromiumRuntime()
        {
            string[] paths = new string[]
            {
                @"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
                @"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
                @"C:\Program Files\Google\Chrome\Application\chrome.exe",
                @"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
            };
            foreach (string p in paths)
            {
                if (File.Exists(p)) return p;
            }
            return null;
        }

        private static int RunSelfTest(int port)
        {
            string[] urls = new string[]
            {
                string.Format("http://127.0.0.1:{0}/index.html", port),
                string.Format("http://127.0.0.1:{0}/data/events_v5_108.js", port),
                string.Format("http://127.0.0.1:{0}/js/events_engine.js", port),
                string.Format("http://127.0.0.1:{0}/assets/bgm_guqin_open.mp3", port),
                string.Format("http://127.0.0.1:{0}/assets/hedong_v5_base_relief.webp", port),
                string.Format("http://127.0.0.1:{0}/assets/ui/hedong_crest.png", port),
                string.Format("http://127.0.0.1:{0}/assets/chunqiu_east_asia_locator.png", port),
                string.Format("http://127.0.0.1:{0}/assets/hedong_jin_locator.png", port),
                string.Format("http://127.0.0.1:{0}/assets/atlas_settlements_v6_2.png", port)
            };
            foreach (string u in urls)
            {
                HttpWebRequest req = (HttpWebRequest)WebRequest.Create(u);
                req.Method = "GET";
                req.Timeout = 5000;
                using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                {
                    if (resp.StatusCode != HttpStatusCode.OK || resp.ContentLength <= 0)
                    {
                        Console.Error.WriteLine("[FAIL] Asset check failed: " + u);
                        return 1;
                    }
                }
            }

            // Verify desktop disk storage API (/api/storage/ping + POST/GET/DELETE)
            string pingUrl = string.Format("http://127.0.0.1:{0}/api/storage/ping", port);
            HttpWebRequest pingReq = (HttpWebRequest)WebRequest.Create(pingUrl);
            pingReq.Method = "GET";
            pingReq.Timeout = 5000;
            using (HttpWebResponse pingResp = (HttpWebResponse)pingReq.GetResponse())
            using (StreamReader sr = new StreamReader(pingResp.GetResponseStream(), Encoding.UTF8))
            {
                string pingBody = sr.ReadToEnd();
                if (pingResp.StatusCode != HttpStatusCode.OK || !pingBody.Contains("desktop_disk"))
                {
                    Console.Error.WriteLine("[FAIL] Storage ping failed: " + pingBody);
                    return 1;
                }
            }

            string slotUrl = string.Format("http://127.0.0.1:{0}/api/storage/_selftest_slot", port);
            string testJson = "{\"ok\":true,\"label\":\"河东残鼎V7.4d\"}";
            byte[] postBytes = Encoding.UTF8.GetBytes(testJson);
            HttpWebRequest postReq = (HttpWebRequest)WebRequest.Create(slotUrl);
            postReq.Method = "POST";
            postReq.ContentType = "application/json; charset=utf-8";
            postReq.ContentLength = postBytes.Length;
            postReq.Timeout = 5000;
            using (Stream rs = postReq.GetRequestStream())
            {
                rs.Write(postBytes, 0, postBytes.Length);
            }
            using (HttpWebResponse postResp = (HttpWebResponse)postReq.GetResponse())
            {
                if (postResp.StatusCode != HttpStatusCode.OK)
                {
                    Console.Error.WriteLine("[FAIL] Storage POST failed");
                    return 1;
                }
            }

            HttpWebRequest getReq = (HttpWebRequest)WebRequest.Create(slotUrl);
            getReq.Method = "GET";
            getReq.Timeout = 5000;
            using (HttpWebResponse getResp = (HttpWebResponse)getReq.GetResponse())
            using (StreamReader sr = new StreamReader(getResp.GetResponseStream(), Encoding.UTF8))
            {
                string got = sr.ReadToEnd();
                if (got != testJson)
                {
                    Console.Error.WriteLine("[FAIL] Storage GET mismatch: " + got);
                    return 1;
                }
            }

            HttpWebRequest delReq = (HttpWebRequest)WebRequest.Create(slotUrl);
            delReq.Method = "DELETE";
            delReq.Timeout = 5000;
            using (HttpWebResponse delResp = (HttpWebResponse)delReq.GetResponse())
            {
                if (delResp.StatusCode != HttpStatusCode.OK)
                {
                    Console.Error.WriteLine("[FAIL] Storage DELETE failed");
                    return 1;
                }
            }

            Console.WriteLine("[PASS] Desktop EXE Embedded Server, Assets & Disk Storage API Verified (port=" + port + ")");
            return 0;
        }

        [STAThread]
        static int Main(string[] args)
        {
            string webDir = FindMvpWebDir();
            if (webDir == null)
            {
                Console.Error.WriteLine("Could not locate mvp_web\\index.html next to HedongDesktop.exe");
                return 2;
            }

            bool selfTest = false;
            bool serveOnly = false;
            int? explicitPort = null;
            string savesDir = Environment.GetEnvironmentVariable("HEDONG_SAVES_DIR");
            if (string.IsNullOrEmpty(savesDir))
            {
                savesDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "HedongCanding",
                    "saves"
                );
            }

            foreach (string arg in args)
            {
                if (string.Equals(arg, "--self-test", StringComparison.OrdinalIgnoreCase))
                {
                    selfTest = true;
                }
                else if (string.Equals(arg, "--serve-only", StringComparison.OrdinalIgnoreCase))
                {
                    serveOnly = true;
                }
                else if (arg.StartsWith("--port=", StringComparison.OrdinalIgnoreCase))
                {
                    int pVal;
                    if (int.TryParse(arg.Substring(7), out pVal) && pVal > 0 && pVal <= 65535)
                    {
                        explicitPort = pVal;
                    }
                }
                else if (arg.StartsWith("--saves-dir=", StringComparison.OrdinalIgnoreCase))
                {
                    string sd = arg.Substring(12).Trim().Trim('"');
                    if (!string.IsNullOrEmpty(sd)) savesDir = sd;
                }
            }

            EmbeddedStaticServer server = new EmbeddedStaticServer(webDir, savesDir, explicitPort);
            server.Start();
            try
            {
                if (selfTest)
                {
                    return RunSelfTest(server.Port);
                }
                if (serveOnly)
                {
                    Console.WriteLine("LISTENING:" + server.Port + " SAVES:" + server.SavesDir);
                    Console.Out.Flush();
                    Thread.Sleep(Timeout.Infinite);
                    return 0;
                }

                string gameUrl = string.Format("http://127.0.0.1:{0}/index.html?client=desktop", server.Port);
                string browserExe = FindChromiumRuntime();
                if (browserExe != null)
                {
                    string profileDir = Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                        "HedongDingDesktop",
                        "Profile"
                    );
                    Directory.CreateDirectory(profileDir);

                    ProcessStartInfo psi = new ProcessStartInfo();
                    psi.FileName = browserExe;
                    psi.Arguments = string.Format(
                        "--app=\"{0}\" --window-size=1600,960 --disable-features=TranslateUI --user-data-dir=\"{1}\"",
                        gameUrl,
                        profileDir
                    );
                    psi.UseShellExecute = false;
                    using (Process proc = Process.Start(psi))
                    {
                        if (proc != null) proc.WaitForExit();
                    }
                }
                else
                {
                    Process.Start(new ProcessStartInfo(gameUrl) { UseShellExecute = true });
                    Thread.Sleep(60000);
                }
                return 0;
            }
            finally
            {
                server.Stop();
            }
        }
    }
}
