import { DEFAULT_DEMO_MONTHLY_BUDGET, DEFAULT_MONTHLY_BUDGET } from "./budget";
import { getLocalDateStr } from "./rotation";
import { normalizeRoomCode } from "./supabase";
import type { AppState, Expense, Member } from "./types";

function hashString(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function rng(seed: number) {
  let s = seed || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}

/** Clean generated sample QRIS card (decorative, not a scannable code). */
export function makeQrisSvg(name: string): string {
  const N = 25;
  const cell = 8;
  const ox = 60;
  const oy = 78;
  const rand = rng(hashString(name));
  const inFinder = (x: number, y: number) =>
    (x < 8 && y < 8) || (x >= N - 8 && y < 8) || (x < 8 && y >= N - 8);
  let dots = "";
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      if (inFinder(x, y)) continue;
      if (rand() > 0.52) dots += `<rect x="${ox + x * cell}" y="${oy + y * cell}" width="${cell}" height="${cell}" rx="1.5"/>`;
    }
  }
  const finder = (fx: number, fy: number) => {
    const x = ox + fx * cell;
    const y = oy + fy * cell;
    return `<rect x="${x}" y="${y}" width="${7 * cell}" height="${7 * cell}" rx="6" fill="#111"/><rect x="${x + cell}" y="${y + cell}" width="${5 * cell}" height="${5 * cell}" rx="4" fill="#fff"/><rect x="${x + 2 * cell}" y="${y + 2 * cell}" width="${3 * cell}" height="${3 * cell}" rx="3" fill="#111"/>`;
  };
  const nmid = `ID${(hashString(name + "id") % 900000000 + 100000000)}`;
  const display = name.toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 400" width="320" height="400">
<rect width="320" height="400" rx="20" fill="#ffffff"/>
<rect width="320" height="52" rx="20" fill="#18181B"/><rect y="30" width="320" height="22" fill="#18181B"/>
<text x="24" y="34" font-family="Arial, sans-serif" font-weight="700" font-size="20" fill="#fff" letter-spacing="2">QRIS</text>
<text x="296" y="33" text-anchor="end" font-family="Arial, sans-serif" font-size="11" fill="#d4d4d8">Contoh Kartu</text>
<text x="160" y="72" text-anchor="middle" font-family="Arial, sans-serif" font-weight="700" font-size="14" fill="#111">SEKAMAR PAY - ${display}</text>
<g fill="#111">${dots}</g>${finder(0, 0)}${finder(N - 7, 0)}${finder(0, N - 7)}
<text x="160" y="300" text-anchor="middle" font-family="Arial, sans-serif" font-size="9" fill="#71717a">NMID : ${nmid}</text>
<text x="160" y="318" text-anchor="middle" font-family="Arial, sans-serif" font-weight="700" font-size="13" fill="#111">${display}</text>
<text x="160" y="338" text-anchor="middle" font-family="Arial, sans-serif" font-size="9" fill="#71717a">Dapat dipindai dengan aplikasi e-wallet &amp; mobile banking</text>
</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function demoMember(id: string, name: string, away = false): Member {
  return {
    id,
    name,
    away,
    qris: {
      image: makeQrisSvg(name),
      accountName: name,
      hash: hashString(name).toString(16).padStart(8, "0").repeat(8),
      verified: true,
    },
  };
}

export function createEmptyState(
  roomName = "",
  roomPassword = "",
  adminName = "",
  otherNames: string[] = [],
): AppState {
  const members: Member[] = [];
  if (adminName.trim()) {
    members.push({ id: `m-${hashString(adminName + Date.now()).toString(36)}`, name: adminName.trim(), away: false, qris: null });
  }
  for (const raw of otherNames) {
    const clean = raw.trim();
    if (!clean) continue;
    members.push({
      id: `m-${hashString(clean + members.length + Date.now()).toString(36)}`,
      name: clean,
      away: false,
      qris: null,
    });
  }
  return {
    version: 5,
    roomCode: normalizeRoomCode(roomName) || `kamar-${Date.now().toString(36)}`,
    roomPassword,
    stateVersion: 1,
    adminMemberId: members[0]?.id ?? "",
    room: {
      name: roomName.trim(),
      type: "Kost",
      budget: DEFAULT_MONTHLY_BUDGET,
      reminderTime: "07:00",
      requireProof: false,
      requireTransactionProof: true,
      budgetEnabled: true,
    },
    members,
    chores: [],
    expenses: [],
    chatMessages: [],
    isDemo: false,
  };
}

export function createDemoState(now: number = Date.now()): AppState {
  const nowDate = new Date(now);
  const todayStr = getLocalDateStr(nowDate);
  const hourMs = 3600000;
  const startOfMonthMs = new Date(nowDate.getFullYear(), nowDate.getMonth(), 1, 0, 5, 0).getTime();
  const hoursAgo = (h: number) => Math.max(startOfMonthMs, now - h * hourMs);

  const members = [
    demoMember("m-kelana", "Kelana"),
    demoMember("m-satria", "Satria"),
    demoMember("m-wildan", "Wildan"),
    demoMember("m-bagas", "Bagas"),
  ];

  const entry = (
    id: string,
    title: string,
    category: Expense["category"],
    amount: number,
    paidBy: string,
    agoHours: number,
  ): Expense => ({
    id,
    title,
    category,
    amount,
    paidBy,
    isPatungan: false,
    createdAt: hoursAgo(agoHours),
    cancelled: false,
  });

  return {
    version: 5,
    roomCode: "demo-preview-readonly",
    roomPassword: "",
    stateVersion: 1,
    adminMemberId: "m-kelana",
    room: {
      name: "Kos Melati 2B (Demo)",
      description: "Kamar demo interaktif offline — tersimpan lokal di browser tanpa menyentuh server.",
      type: "Kost",
      budget: DEFAULT_DEMO_MONTHLY_BUDGET,
      reminderTime: "07:00",
      requireProof: false,
      requireTransactionProof: true,
      budgetEnabled: true,
    },
    members,
    chores: [
      {
        id: "c-sampah",
        name: "Buang Sampah",
        mode: "interval",
        durationDays: 7,
        periodStartDate: todayStr,
        intervalDays: 2,
        rotationOrder: ["m-kelana", "m-satria", "m-wildan", "m-bagas"],
        currentAssigneeId: "m-kelana",
        cost: 0,
        category: "Kebersihan",
        isPatungan: false,
      },
      {
        id: "c-pel",
        name: "Sapu & Pel Lantai",
        mode: "shift",
        durationDays: 7,
        periodStartDate: todayStr,
        intervalDays: 3,
        rotationOrder: ["m-satria", "m-wildan", "m-bagas", "m-kelana"],
        currentAssigneeId: "m-satria",
        cost: 0,
        category: "Kebersihan",
        isPatungan: false,
      },
      {
        id: "c-galon",
        name: "Isi Galon",
        mode: "event",
        durationDays: 7,
        periodStartDate: todayStr,
        intervalDays: 1,
        rotationOrder: ["m-wildan", "m-bagas", "m-kelana", "m-satria"],
        currentAssigneeId: "m-wildan",
        cost: 20000,
        category: "Air",
        isPatungan: false,
      },
      {
        id: "c-listrik",
        name: "Token Listrik",
        mode: "event",
        durationDays: 7,
        periodStartDate: todayStr,
        intervalDays: 1,
        rotationOrder: ["m-bagas", "m-kelana", "m-satria", "m-wildan"],
        currentAssigneeId: "m-bagas",
        cost: 100000,
        category: "Listrik",
        isPatungan: false,
      },
    ],
    expenses: [
      entry("e-listrik", "Token Listrik", "Listrik", 100000, "m-satria", 72),
      entry("e-galon", "Isi Galon", "Air", 20000, "m-kelana", 36),
      entry("e-sampah", "Buang Sampah", "Kebersihan", 0, "m-bagas", 18),
    ],
    chatMessages: [],
    isDemo: true,
  };
}
