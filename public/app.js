const socket = io();
const $ = id => document.getElementById(id);
let roomId = null;
let myName = "Convidado";
let myId = null;
let screenStream = null;
let micStream = null;
let micEnabled = false;
const peers = new Map();
const peerNames = new Map();

function toast(text) {
  const el = $("toast");
  el.textContent = text;
  el.classList.add("show");
  setTimeout(() => el.classList.remove("show"), 2600);
}
function showError(text) { $("lobbyError").textContent = text || ""; }
function enterRoom(data) {
  roomId = data.roomId;
  myId = data.selfId;
  $("lobby").classList.add("hidden");
  $("room").classList.remove("hidden");
  $("roomLabel").textContent = roomId;
  $("roomHint").textContent = "Envie o código para seus amigos entrarem.";
  data.peers.forEach(p => {
    peerNames.set(p.id, p.name);
    createPeer(p.id, true);
  });
  renderPeople(data.members);
  toast("Você entrou na sala!");
}
function createPeer(peerId, initiator) {
  if (peers.has(peerId)) return peers.get(peerId);
  const pc = new RTCPeerConnection({
    iceServers: [{ urls: "stun:stun.l.google.com:19302" }]
  });
  peers.set(peerId, pc);
  pc.onicecandidate = e => {
    if (e.candidate) socket.emit("signal", { to: peerId, data: { candidate: e.candidate } });
  };
  pc.ontrack = e => {
    let video = document.getElementById(`video-${peerId}`);
    if (!video) {
      $("emptyStage").classList.add("hidden");
      video = document.createElement("video");
      video.id = `video-${peerId}`;
      video.className = "remote-video";
      video.autoplay = true;
      video.playsInline = true;
      video.controls = true;
      $("videoGrid").appendChild(video);
    }
    video.srcObject = e.streams[0];
    $("shareState").textContent = `${peerNames.get(peerId) || "Participante"} está transmitindo`;
  };
  pc.onconnectionstatechange = () => {
    if (["failed", "closed", "disconnected"].includes(pc.connectionState)) {
      // Keep the room active; transient network changes may recover.
    }
  };
  if (micStream) micStream.getAudioTracks().forEach(t => pc.addTrack(t, micStream));
  if (screenStream) screenStream.getVideoTracks().forEach(t => pc.addTrack(t, screenStream));
  if (initiator) {
    pc.createOffer().then(o => pc.setLocalDescription(o))
      .then(() => socket.emit("signal", { to: peerId, data: { description: pc.localDescription } }))
      .catch(err => toast("Falha ao iniciar conexão: " + err.message));
  }
  return pc;
}

socket.on("peer:joined", p => {
  peerNames.set(p.id, p.name);
  renderPeopleFromSocket();
  toast(`${p.name} entrou na sala.`);
});
socket.on("peer:left", p => {
  const pc = peers.get(p.id);
  if (pc) pc.close();
  peers.delete(p.id);
  peerNames.delete(p.id);
  const video = document.getElementById(`video-${p.id}`);
  if (video) video.remove();
  if (!$("videoGrid").querySelector("video")) {
    $("emptyStage").classList.remove("hidden");
    $("shareState").textContent = "Ninguém está compartilhando";
  }
  renderPeopleFromSocket();
});
socket.on("room:members", members => renderPeople(members));
socket.on("signal", async ({ from, data }) => {
  try {
    let pc = peers.get(from);
    if (!pc) pc = createPeer(from, false);
    if (data.description) {
      await pc.setRemoteDescription(data.description);
      if (data.description.type === "offer") {
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit("signal", { to: from, data: { description: pc.localDescription } });
      }
    } else if (data.candidate) {
      await pc.addIceCandidate(data.candidate);
    }
  } catch (err) {
    toast("Problema na conexão de mídia: " + err.message);
  }
});
socket.on("chat:message", m => addMessage(m.name, m.text, m.time));

function renderPeople(members) {
  $("peopleCount").textContent = members.length;
  $("peopleList").innerHTML = "";
  members.forEach(p => {
    const row = document.createElement("div");
    row.className = "person";
    const avatar = document.createElement("div");
    avatar.className = "avatar";
    avatar.textContent = (p.name || "?").slice(0, 1).toUpperCase();
    const label = document.createElement("span");
    label.textContent = p.name + (p.id === myId ? " (você)" : "");
    row.append(avatar, label);
    $("peopleList").appendChild(row);
  });
}
function renderPeopleFromSocket() {
  const members = [{ id: myId, name: myName }, ...[...peerNames].map(([id, name]) => ({ id, name }))];
  renderPeople(members);
}
function addMessage(name, text, time) {
  const empty = $("chatMessages").querySelector(".chat-empty");
  if (empty) empty.remove();
  const wrap = document.createElement("div");
  wrap.className = "message";
  const author = document.createElement("div");
  author.className = "author";
  author.textContent = name;
  const body = document.createElement("div");
  body.className = "body";
  body.textContent = text;
  const stamp = document.createElement("span");
  stamp.className = "time";
  stamp.textContent = new Date(time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  author.appendChild(stamp);
  wrap.append(author, body);
  $("chatMessages").appendChild(wrap);
  $("chatMessages").scrollTop = $("chatMessages").scrollHeight;
}
function joinCallback(result) {
  if (!result.ok) return showError(result.error);
  showError("");
  enterRoom(result);
}
$("createBtn").onclick = () => {
  myName = $("name").value.trim() || "Convidado";
  socket.emit("room:create", { name: myName }, joinCallback);
};
$("joinBtn").onclick = () => {
  myName = $("name").value.trim() || "Convidado";
  socket.emit("room:join", { roomId: $("roomCode").value.trim().toUpperCase(), name: myName }, joinCallback);
};
$("roomCode").addEventListener("input", e => e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8));
$("copyCode").onclick = async () => {
  try { await navigator.clipboard.writeText(roomId); toast("Código copiado!"); }
  catch { toast("Código da sala: " + roomId); }
};

$("shareBtn").onclick = async () => {
  try {
    screenStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    screenStream.getVideoTracks()[0].addEventListener("ended", stopScreenShare);
    for (const [id, pc] of peers) {
      const track = screenStream.getVideoTracks()[0];
      const sender = pc.getSenders().find(s => s.track && s.track.kind === "video");
      if (sender) await sender.replaceTrack(track);
      else pc.addTrack(track, screenStream);
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      socket.emit("signal", { to: id, data: { description: pc.localDescription } });
    }
    $("shareBtn").disabled = true;
    $("stopShareBtn").disabled = false;
    $("shareState").textContent = "Você está compartilhando";
    toast("Compartilhamento iniciado.");
  } catch (err) {
    if (err.name !== "NotAllowedError") toast("Não foi possível compartilhar: " + err.message);
  }
};
function stopScreenShare() {
  if (screenStream) screenStream.getTracks().forEach(t => t.stop());
  screenStream = null;
  $("shareBtn").disabled = false;
  $("stopShareBtn").disabled = true;
  $("shareState").textContent = "Compartilhamento encerrado";
  for (const pc of peers.values()) {
    pc.getSenders().filter(s => s.track && s.track.kind === "video").forEach(s => s.replaceTrack(null));
  }
}
$("stopShareBtn").onclick = stopScreenShare;

$("micBtn").onclick = async () => {
  try {
    if (!micEnabled) {
      micStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      for (const pc of peers.values()) {
        micStream.getAudioTracks().forEach(track => pc.addTrack(track, micStream));
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        const peerId = [...peers].find(([, v]) => v === pc)?.[0];
        if (peerId) socket.emit("signal", { to: peerId, data: { description: pc.localDescription } });
      }
      micEnabled = true;
      $("micBtn").textContent = "Microfone: ligado";
      toast("Microfone ligado.");
    } else {
      micStream.getTracks().forEach(t => t.stop());
      micStream = null;
      micEnabled = false;
      $("micBtn").textContent = "Microfone: desligado";
      toast("Microfone desligado.");
    }
  } catch (err) {
    toast("Não foi possível acessar o microfone: " + err.message);
  }
};

$("chatForm").onsubmit = e => {
  e.preventDefault();
  const text = $("chatInput").value.trim();
  if (!text) return;
  socket.emit("chat:message", { text });
  $("chatInput").value = "";
};
$("leaveBtn").onclick = () => leaveRoom();
function leaveRoom() {
  stopScreenShare();
  if (micStream) micStream.getTracks().forEach(t => t.stop());
  peers.forEach(pc => pc.close());
  peers.clear();
  peerNames.clear();
  socket.emit("room:leave");
  roomId = null;
  $("room").classList.add("hidden");
  $("lobby").classList.remove("hidden");
  $("chatMessages").innerHTML = '<div class="chat-empty">As mensagens aparecerão aqui.</div>';
  $("videoGrid").innerHTML = '<div id="emptyStage" class="empty-stage"><div class="screen-icon">▣</div><h3>A tela compartilhada aparecerá aqui</h3><p>Use “Compartilhar minha tela” para mostrar uma janela, aba ou monitor.</p></div>';
  $("shareState").textContent = "Ninguém está compartilhando";
}
window.addEventListener("beforeunload", () => {
  if (screenStream) screenStream.getTracks().forEach(t => t.stop());
  if (micStream) micStream.getTracks().forEach(t => t.stop());
});
