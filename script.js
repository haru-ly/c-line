import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js";
import {
  getAuth, signInWithEmailAndPassword, signOut, onAuthStateChanged,
  createUserWithEmailAndPassword
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js";
import {
  getFirestore, doc, getDoc, setDoc, updateDoc, deleteDoc, collection,
  addDoc, onSnapshot, query, orderBy, where, getDocs, serverTimestamp, arrayUnion
} from "https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js";

const firebaseConfig = {
  apiKey: "AIzaSyAHxw2tGU85k9kBXhxrZqjkbHiAfk6AjAE",
  authDomain: "cline-official.firebaseapp.com",
  projectId: "cline-official",
  storageBucket: "cline-official.firebasestorage.app",
  messagingSenderId: "267053175964",
  appId: "1:267053175964:web:3fb033698e7801221b4959"
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const ADMIN_ROLES = ["대표", "임원진"];
const CREATOR_ROLES = ["대표", "임원진", "직원"];

let currentUser = null;   // firebase auth user
let currentProfile = null; // firestore user doc
let currentRoomId = null;
let unsubMessages = null;
let unsubRooms = null;
let allRooms = [];

const $ = (id) => document.getElementById(id);

function isAdmin() { return currentProfile && ADMIN_ROLES.includes(currentProfile.role); }
function canCreateRoom() { return currentProfile && CREATOR_ROLES.includes(currentProfile.role); }
function isJoined(roomId) { return currentProfile && Array.isArray(currentProfile.joinedRooms) && currentProfile.joinedRooms.includes(roomId); }
function canManageRoom(room) { return room && (isAdmin() || room.createdBy === currentUser.uid); }
function generateRandomCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

/* ---------------- 로그인 ---------------- */

$("login-btn").addEventListener("click", async () => {
  const email = $("login-email").value.trim();
  const pw = $("login-pw").value;
  $("login-error").textContent = "";
  if (!email || !pw) { $("login-error").textContent = "이메일과 비밀번호를 입력하세요."; return; }
  try {
    await signInWithEmailAndPassword(auth, email, pw);
  } catch (e) {
    $("login-error").textContent = "로그인 실패: 이메일 또는 비밀번호를 확인하세요.";
  }
});

$("logout-btn").addEventListener("click", () => signOut(auth));

onAuthStateChanged(auth, async (user) => {
  if (user) {
    const snap = await getDoc(doc(db, "users", user.uid));
    if (!snap.exists()) {
      $("login-error").textContent = "사용자 정보가 없습니다. 관리자에게 문의하세요.";
      await signOut(auth);
      return;
    }
    const profile = snap.data();
    if (profile.disabled) {
      $("login-error").textContent = "비활성화된 계정입니다.";
      await signOut(auth);
      return;
    }
    currentUser = user;
    currentProfile = profile;
    enterApp();
  } else {
    currentUser = null;
    currentProfile = null;
    if (unsubMessages) unsubMessages();
    if (unsubRooms) unsubRooms();
    $("login-screen").classList.remove("hidden");
    $("app-screen").classList.add("hidden");
  }
});

/* ---------------- 앱 진입 ---------------- */

function enterApp() {
  $("login-screen").classList.add("hidden");
  $("app-screen").classList.remove("hidden");
  $("me-name").textContent = currentProfile.name || currentUser.email;
  $("me-role").textContent = currentProfile.role;

  $("create-room-btn").classList.toggle("hidden", !canCreateRoom());
  $("member-list-btn").classList.toggle("hidden", !isAdmin());
  $("register-user-btn").classList.toggle("hidden", !isAdmin());

  listenRooms();
}

function listenRooms() {
  if (unsubRooms) unsubRooms();
  const q = query(collection(db, "chatrooms"), orderBy("createdAt", "desc"));
  unsubRooms = onSnapshot(q, (snap) => {
    allRooms = [];
    snap.forEach((d) => allRooms.push({ id: d.id, ...d.data() }));
    renderRoomList();
  });
}

function renderRoomList() {
  const list = $("room-list");
  list.innerHTML = "";
  const visibleRooms = isAdmin() ? allRooms : allRooms.filter(r => isJoined(r.id));
  if (visibleRooms.length === 0) {
    list.innerHTML = `<div style="font-size:12px;color:var(--text-light);padding:6px;">참여 중인 채팅방이 없습니다.</div>`;
  }
  visibleRooms.forEach((room) => {
    const div = document.createElement("div");
    div.className = "room-item" + (room.id === currentRoomId ? " active" : "");
    div.innerHTML = `<span>${escapeHtml(room.name)}</span>${room.code ? '<span class="room-lock">🔒</span>' : ''}`;
    div.addEventListener("click", () => openRoom(room.id));
    list.appendChild(div);
  });
}

/* ---------------- 채팅방 열기 ---------------- */

async function openRoom(roomId) {
  currentRoomId = roomId;
  renderRoomList();
  const room = allRooms.find(r => r.id === roomId);
  if (!room) return;

  $("empty-state").classList.add("hidden");
  $("chat-view").classList.remove("hidden");
  $("chat-room-name").textContent = room.name;
  $("chat-room-meta").textContent = room.code ? "입장 코드 있음" : "공개 채팅방";
  $("room-settings-btn").classList.toggle("hidden", !canManageRoom(room));

  if (unsubMessages) unsubMessages();
  const q = query(collection(db, "chatrooms", roomId, "messages"), orderBy("createdAt", "asc"));
  unsubMessages = onSnapshot(q, (snap) => {
    const msgs = [];
    snap.forEach((d) => msgs.push({ id: d.id, ...d.data() }));
    renderMessages(msgs);
  });
}

function renderMessages(msgs) {
  const box = $("messages");
  box.innerHTML = "";
  msgs.forEach((m) => {
    const mine = currentUser && m.uid === currentUser.uid;
    const div = document.createElement("div");
    div.className = "msg" + (mine ? " mine" : "");
    const time = m.createdAt && m.createdAt.toDate ? m.createdAt.toDate().toLocaleString("ko-KR", { hour12: false }) : "";
    const editedTag = m.editedAt ? " (수정됨)" : "";
    div.innerHTML = `
      <div class="msg-author">${escapeHtml(m.name || "")}</div>
      <div class="msg-text"></div>
      <div class="msg-meta">${time}${editedTag}</div>
      <div class="msg-actions"></div>
    `;
    div.querySelector(".msg-text").textContent = m.text;

    const canModify = mine || isAdmin();
    if (canModify) {
      const actions = div.querySelector(".msg-actions");
      const editSpan = document.createElement("span");
      editSpan.textContent = "수정";
      editSpan.addEventListener("click", () => editMessage(m));
      const delSpan = document.createElement("span");
      delSpan.textContent = "삭제";
      delSpan.addEventListener("click", () => deleteMessage(m));
      actions.appendChild(editSpan);
      actions.appendChild(delSpan);
    }
    box.appendChild(div);
  });
  box.scrollTop = box.scrollHeight;
}

async function editMessage(m) {
  const newText = prompt("메시지 수정", m.text);
  if (newText === null || newText.trim() === "" || newText === m.text) return;
  await updateDoc(doc(db, "chatrooms", currentRoomId, "messages", m.id), {
    text: newText.trim(),
    editedAt: serverTimestamp()
  });
}

async function deleteMessage(m) {
  if (!confirm("메시지를 삭제하시겠습니까?")) return;
  await deleteDoc(doc(db, "chatrooms", currentRoomId, "messages", m.id));
}

$("send-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const input = $("message-input");
  const text = input.value.trim();
  if (!text || !currentRoomId) return;
  input.value = "";
  await addDoc(collection(db, "chatrooms", currentRoomId, "messages"), {
    text,
    uid: currentUser.uid,
    name: currentProfile.name || currentUser.email,
    createdAt: serverTimestamp(),
    editedAt: null
  });
});

/* ---------------- 채팅방 생성 ---------------- */

$("create-room-btn").addEventListener("click", () => openModal("create-room-modal"));
$("new-room-random").addEventListener("click", () => { $("new-room-code").value = generateRandomCode(); });

$("create-room-confirm").addEventListener("click", async () => {
  const name = $("new-room-name").value.trim();
  const code = $("new-room-code").value.trim();
  $("create-room-error").textContent = "";
  if (!name) { $("create-room-error").textContent = "채팅방 이름을 입력하세요."; return; }
  try {
    const newRoom = await addDoc(collection(db, "chatrooms"), {
      name,
      code: code || null,
      createdBy: currentUser.uid,
      createdByName: currentProfile.name || currentUser.email,
      createdAt: serverTimestamp()
    });
    // 생성자는 자동으로 참여 처리
    await updateDoc(doc(db, "users", currentUser.uid), {
      joinedRooms: arrayUnion(newRoom.id)
    });
    currentProfile.joinedRooms = currentProfile.joinedRooms || [];
    currentProfile.joinedRooms.push(newRoom.id);
    $("new-room-name").value = "";
    $("new-room-code").value = "";
    closeModal("create-room-modal");
  } catch (e) {
    $("create-room-error").textContent = "생성 실패: " + e.message;
  }
});

/* ---------------- 채팅방 수정/삭제 ---------------- */

$("room-settings-btn").addEventListener("click", () => {
  const room = allRooms.find(r => r.id === currentRoomId);
  if (!room || !canManageRoom(room)) return;
  $("edit-room-name").value = room.name;
  $("edit-room-code").value = room.code || "";
  $("edit-room-error").textContent = "";
  openModal("edit-room-modal");
});

$("edit-room-random").addEventListener("click", () => { $("edit-room-code").value = generateRandomCode(); });

$("edit-room-confirm").addEventListener("click", async () => {
  const name = $("edit-room-name").value.trim();
  const code = $("edit-room-code").value.trim();
  $("edit-room-error").textContent = "";
  if (!name) { $("edit-room-error").textContent = "채팅방 이름을 입력하세요."; return; }
  try {
    await updateDoc(doc(db, "chatrooms", currentRoomId), {
      name,
      code: code || null
    });
    $("chat-room-name").textContent = name;
    $("chat-room-meta").textContent = code ? "입장 코드 있음" : "공개 채팅방";
    closeModal("edit-room-modal");
  } catch (e) {
    $("edit-room-error").textContent = "수정 실패: " + e.message;
  }
});

$("edit-room-delete").addEventListener("click", async () => {
  if (!confirm("이 채팅방을 삭제하시겠습니까? 모든 메시지가 함께 삭제되지는 않으며, 방 정보만 제거됩니다.")) return;
  try {
    // 메시지들도 함께 삭제
    const msgsSnap = await getDocs(collection(db, "chatrooms", currentRoomId, "messages"));
    await Promise.all(msgsSnap.docs.map(d => deleteDoc(d.ref)));
    await deleteDoc(doc(db, "chatrooms", currentRoomId));
    closeModal("edit-room-modal");
    $("chat-view").classList.add("hidden");
    $("empty-state").classList.remove("hidden");
    currentRoomId = null;
  } catch (e) {
    alert("삭제 실패: " + e.message);
  }
});

/* ---------------- 코드로 입장 ---------------- */

$("join-room-btn").addEventListener("click", () => openModal("join-room-modal"));

$("join-room-confirm").addEventListener("click", async () => {
  const code = $("join-room-code").value.trim();
  $("join-room-error").textContent = "";
  if (!code) { $("join-room-error").textContent = "코드를 입력하세요."; return; }
  const q = query(collection(db, "chatrooms"), where("code", "==", code));
  const snap = await getDocs(q);
  if (snap.empty) { $("join-room-error").textContent = "일치하는 채팅방이 없습니다."; return; }
  const roomDoc = snap.docs[0];
  await updateDoc(doc(db, "users", currentUser.uid), {
    joinedRooms: arrayUnion(roomDoc.id)
  });
  currentProfile.joinedRooms = currentProfile.joinedRooms || [];
  if (!currentProfile.joinedRooms.includes(roomDoc.id)) currentProfile.joinedRooms.push(roomDoc.id);
  $("join-room-code").value = "";
  closeModal("join-room-modal");
  renderRoomList();
  openRoom(roomDoc.id);
});

/* ---------------- 멤버 관리 (관리자) ---------------- */

$("member-list-btn").addEventListener("click", async () => {
  openModal("member-list-modal");
  const snap = await getDocs(collection(db, "users"));
  const list = $("member-list");
  list.innerHTML = "";
  snap.forEach((d) => {
    const u = d.data();
    const div = document.createElement("div");
    div.className = "member-item";
    div.innerHTML = `
      <div class="member-info">
        <div>${escapeHtml(u.name || "(이름없음)")}</div>
        <div class="m-role">${escapeHtml(u.role)}</div>
      </div>
    `;
    if (d.id !== currentUser.uid) {
      const btn = document.createElement("button");
      btn.textContent = "삭제";
      btn.addEventListener("click", async () => {
        if (!confirm(`${u.name} 님을 삭제하시겠습니까?`)) return;
        await deleteDoc(doc(db, "users", d.id));
        div.remove();
      });
      div.appendChild(btn);
    }
    list.appendChild(div);
  });
});

/* ---------------- 멤버 등록 (관리자) ---------------- */

$("register-user-btn").addEventListener("click", () => openModal("register-user-modal"));

$("register-user-confirm").addEventListener("click", async () => {
  const name = $("new-user-name").value.trim();
  const email = $("new-user-email").value.trim();
  const pw = $("new-user-pw").value;
  const role = $("new-user-role").value;
  $("register-user-error").textContent = "";
  if (!name || !email || pw.length < 6) {
    $("register-user-error").textContent = "이름, 이메일, 6자 이상 비밀번호를 입력하세요.";
    return;
  }
  try {
    // 보조 앱 인스턴스로 새 계정 생성 (현재 관리자 세션 유지)
    const secondaryApp = initializeApp(firebaseConfig, "secondary-" + Date.now());
    const secondaryAuth = getAuth(secondaryApp);
    const cred = await createUserWithEmailAndPassword(secondaryAuth, email, pw);
    await setDoc(doc(db, "users", cred.user.uid), {
      name,
      email,
      role,
      disabled: false,
      joinedRooms: [],
      createdAt: serverTimestamp()
    });
    await signOut(secondaryAuth);
    $("new-user-name").value = "";
    $("new-user-email").value = "";
    $("new-user-pw").value = "";
    closeModal("register-user-modal");
    alert("멤버가 등록되었습니다.");
  } catch (e) {
    $("register-user-error").textContent = "등록 실패: " + e.message;
  }
});

/* ---------------- 모달 공용 ---------------- */

function openModal(id) { $(id).classList.remove("hidden"); }
function closeModal(id) { $(id).classList.add("hidden"); }

document.querySelectorAll("[data-close]").forEach((btn) => {
  btn.addEventListener("click", () => closeModal(btn.dataset.close));
});

function escapeHtml(str) {
  const div = document.createElement("div");
  div.textContent = str ?? "";
  return div.innerHTML;
}
