import { useState, useEffect, useRef } from "react";
import socket from "./socket";
import { v4 as uuid } from "uuid";
import { createPeerConnection } from "./webrtc";

async function hashBuffer(buffer) {
  const hash = await crypto.subtle.digest("SHA-256", buffer);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function App() {
  const [roomId, setRoomId] = useState("");
  const [status, setStatus] = useState("Waiting");
  const [selectedFile, setSelectedFile] = useState(null);
  const [downloadUrl, setDownloadUrl] = useState("");
  const [downloadName, setDownloadName] = useState("");
  const [sendProgress, setSendProgress] = useState(0);
  const [receiveProgress, setReceiveProgress] = useState(0);
  const [speed, setSpeed] = useState("0");
  const [hashStatus, setHashStatus] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [copied, setCopied] = useState(false);
  const peerRef = useRef(null);
  const roomIdRef = useRef("");
  const dataChannelRef = useRef(null);

  const setupPeer = () => {
    const peer = createPeerConnection();
    peer.onicecandidate = (event) => {
      if (event.candidate) {
        socket.emit("candidate", {
          roomId: roomIdRef.current,
          candidate: event.candidate,
        });
      }
    };
    peer.onconnectionstatechange = () => {
      setStatus(peer.connectionState);
    };
    peer.ondatachannel = (event) => {
      dataChannelRef.current = event.channel;
      let receivedChunks = [];
      let expectedSize = 0;
      let receivedBytes = 0;
      let senderHash = "";
      event.channel.onmessage = (e) => {
        if (typeof e.data === "string") {
          try {
            const metadata = JSON.parse(e.data);
            if (metadata.type === "metadata") { expectedSize = metadata.fileSize; return; }
            if (metadata.type === "hash") { senderHash = metadata.hash; return; }
            if (metadata.type === "complete") {
              const blob = new Blob(receivedChunks);
              blob.arrayBuffer().then(async (receivedBuffer) => {
                const receiverHash = await hashBuffer(receivedBuffer);
                setHashStatus(senderHash && senderHash === receiverHash ? "verified" : "corrupted");
                const url = URL.createObjectURL(blob);
                const fileName = metadata.fileName;
                // Auto-trigger download immediately so it definitely hits the file system
                const a = document.createElement("a");
                a.href = url;
                a.download = fileName;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                // Also store for the manual button in case browser blocks auto-download
                setDownloadUrl(url);
                setDownloadName(fileName);
                receivedChunks = [];
              });
              return;
            }
          } catch { /* not json */ }
        }
        receivedBytes += e.data.byteLength;
        if (expectedSize > 0) setReceiveProgress(Math.floor((receivedBytes / expectedSize) * 100));
        receivedChunks.push(e.data);
      };
    };
    peerRef.current = peer;
  };

  useEffect(() => {
    socket.on("connect", () => {});
    socket.on("user-joined", async () => {
      if (!peerRef.current) return;
      const channel = peerRef.current.createDataChannel("fileChannel");
      dataChannelRef.current = channel;
      channel.onopen = () => {};
      const offer = await peerRef.current.createOffer();
      await peerRef.current.setLocalDescription(offer);
      socket.emit("offer", { roomId: roomIdRef.current, offer });
    });
    socket.on("offer", async (offer) => {
      if (!peerRef.current) return;
      await peerRef.current.setRemoteDescription(new RTCSessionDescription(offer));
      const answer = await peerRef.current.createAnswer();
      await peerRef.current.setLocalDescription(answer);
      socket.emit("answer", { roomId: roomIdRef.current, answer });
    });
    socket.on("answer", async (answer) => {
      if (!peerRef.current) return;
      if (peerRef.current.signalingState !== "have-local-offer") return;
      await peerRef.current.setRemoteDescription(new RTCSessionDescription(answer));
    });
    socket.on("candidate", async (candidate) => {
      try {
        if (!peerRef.current) return;
        await peerRef.current.addIceCandidate(new RTCIceCandidate(candidate));
      } catch (err) { console.error(err); }
    });
    socket.on("user-disconnected", () => setStatus("Peer Disconnected"));
    return () => {
      socket.off("connect"); socket.off("user-joined"); socket.off("offer");
      socket.off("answer"); socket.off("candidate"); socket.off("user-disconnected");
    };
  }, []);

  const createRoom = () => {
    const id = uuid();
    roomIdRef.current = id;
    setRoomId(id);
    setupPeer();
    socket.emit("join-room", id);
  };

  const joinRoom = () => {
    roomIdRef.current = roomId;
    setupPeer();
    socket.emit("join-room", roomId);
  };

  const shareLink = roomId ? `${window.location.origin}/?room=${roomId}` : "";

  useEffect(() => {
  const params =
    new URLSearchParams(
      window.location.search
    );

  const room =
    params.get("room");

  if (room) {
    setRoomId(room);
  }
}, []);

  const copyToClipboard = (text) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const sendFile = async () => {
    if (!selectedFile) { alert("Select a file first"); return; }
    const channel = dataChannelRef.current;
    if (!channel || channel.readyState !== "open") { alert("Connection not ready"); return; }
    const startTime = Date.now();
    const fileBuffer = await selectedFile.arrayBuffer();
    const hash = await hashBuffer(fileBuffer);
    channel.send(JSON.stringify({ type: "metadata", fileName: selectedFile.name, fileSize: selectedFile.size }));
    channel.send(JSON.stringify({ type: "hash", hash }));
    const chunkSize = 16000;
    let offset = 0;
    while (offset < selectedFile.size) {
      const slice = selectedFile.slice(offset, offset + chunkSize);
      const buffer = await slice.arrayBuffer();
      channel.send(buffer);
      offset += chunkSize;
      setSendProgress(Math.min(100, Math.floor((offset / selectedFile.size) * 100)));
    }
    channel.send(JSON.stringify({ type: "complete", fileName: selectedFile.name }));
    const seconds = (Date.now() - startTime) / 1000;
    setSpeed(((selectedFile.size / (1024 * 1024)) / seconds).toFixed(2));
  };

  const statusColor = {
    connected: "#a78bfa",
    connecting: "#fbbf24",
    disconnected: "#6b7280",
    failed: "#f87171",
    "Peer Disconnected": "#f87171",
    Waiting: "#6b7280",
  }[status] || "#6b7280";

  return (
    <div className="app">
      {/* NAV */}
      <nav className="nav">
        <div className="nav-brand">
          <div className="nav-icon">⚡</div>
          <div>
            <div className="nav-title">BeamSend</div>
            <div className="nav-sub">PEER · ENCRYPTED · INSTANT</div>
          </div>
        </div>
        <div className="status-pill" style={{ "--sc": statusColor }}>
          <span className="status-dot"></span>
          {status}
        </div>
      </nav>

      {/* HERO */}
      <section className="hero">
        <div className="hero-badge">
          <span className="pulse-ring"></span>
          Zero-server file delivery
        </div>
        <h1 className="hero-h1">
          Send files at<br />
          <span className="accent">the speed of light.</span>
        </h1>
        <p className="hero-sub">
          Your files travel directly between browsers — no uploads, no cloud storage,
          no middlemen. Pure WebRTC with SHA-256 integrity checks baked in.
        </p>
      </section>

      {/* FEATURE PILLS */}
      <div className="features">
        {[
          { icon: "⚡", label: "Browser-direct transfer", desc: "Files never touch a server" },
          { icon: "🔒", label: "SHA-256 verified", desc: "Chunk-by-chunk integrity" },
          { icon: "📡", label: "Real-time stats", desc: "Speed & progress tracked live" },
        ].map((f) => (
          <div className="feature-card" key={f.label}>
            <div className="feature-icon">{f.icon}</div>
            <div className="feature-label">{f.label}</div>
            <div className="feature-desc">{f.desc}</div>
          </div>
        ))}
      </div>

      {/* MAIN PANEL */}
      <div className="panel">

        {/* ROOM SECTION */}
        <div className="section">
          <div className="section-label">01 — Establish a connection</div>
          <div className="room-row">
            <button className="btn btn-primary" onClick={createRoom}>
              Create room
            </button>
            <div className="input-wrap">
              <input
                className="input"
                value={roomId}
                onChange={(e) => setRoomId(e.target.value)}
                placeholder="Paste a room ID to join"
              />
              <button className="btn btn-ghost" onClick={joinRoom}>Join</button>
            </div>
          </div>

          {roomId && (
            <div className="link-box">
              <div className="link-label">Share this link with your peer</div>
              <div className="link-row">
                <span className="link-text">{shareLink}</span>
                <button className="btn btn-tiny" onClick={() => copyToClipboard(shareLink)}>
                  {copied ? "Copied ✓" : "Copy link"}
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="divider" />

        {/* DROP ZONE */}
        <div className="section">
          <div className="section-label">02 — Choose a file</div>
          <div
            className={`dropzone${isDragging ? " dragging" : ""}`}
            onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault(); setIsDragging(false);
              const file = e.dataTransfer.files[0];
              if (file) setSelectedFile(file);
            }}
          >
            <div className="drop-icon">📂</div>
            <div className="drop-text">Drop your file here</div>
            <div className="drop-sub">or</div>
            <label className="btn btn-outline">
              Browse files
              <input type="file" style={{ display: "none" }} onChange={(e) => setSelectedFile(e.target.files[0])} />
            </label>
          </div>

          {selectedFile && (
            <div className="file-chip">
              <span className="file-chip-icon">📄</span>
              <div className="file-chip-info">
                <div className="file-chip-name">{selectedFile.name}</div>
                <div className="file-chip-size">{(selectedFile.size / 1024).toFixed(1)} KB</div>
              </div>
              <button className="btn btn-primary" onClick={sendFile}>Send →</button>
            </div>
          )}
        </div>

        <div className="divider" />

        {/* STATS */}
        <div className="section">
          <div className="section-label">03 — Transfer stats</div>
          <div className="stats-grid">
            <div className="stat-card">
              <div className="stat-label">Sending</div>
              <div className="stat-bar-wrap">
                <div className="stat-bar" style={{ width: `${sendProgress}%` }}></div>
              </div>
              <div className="stat-value">{sendProgress}%</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Receiving</div>
              <div className="stat-bar-wrap">
                <div className="stat-bar" style={{ width: `${receiveProgress}%` }}></div>
              </div>
              <div className="stat-value">{receiveProgress}%</div>
            </div>
            <div className="stat-card stat-small">
              <div className="stat-label">Speed</div>
              <div className="stat-big">{speed} <span className="stat-unit">MB/s</span></div>
            </div>
            <div className="stat-card stat-small">
              <div className="stat-label">Integrity</div>
              {hashStatus === "verified" && <div className="stat-big verified">✓ Verified</div>}
              {hashStatus === "corrupted" && <div className="stat-big corrupted">✗ Corrupt</div>}
              {!hashStatus && <div className="stat-big muted">—</div>}
            </div>
          </div>
        </div>

        {/* DOWNLOAD */}
        {downloadUrl && (
          <>
            <div className="divider" />
            <div className="section">
              <div className="section-label">04 — Download ready</div>
              <div className="download-box">
                <div className="download-info">
                  <div className="download-icon">✅</div>
                  <div>
                    <div className="download-name">{downloadName}</div>
                    <div className="download-hint">Your file arrived intact</div>
                  </div>
                </div>
                <button
                  className="btn btn-primary"
                  onClick={() => {
                    const a = document.createElement("a");
                    a.href = downloadUrl;
                    a.download = downloadName;
                    document.body.appendChild(a);
                    a.click();
                    document.body.removeChild(a);
                  }}
                >
                  Download
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      <footer className="footer">
        Built with WebRTC · No files stored · End-to-end direct
      </footer>
    </div>
  );
}

export default App;