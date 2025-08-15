import React, { useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";

/**
 * Race Leaderboard Replay — Rank + Real-time Progress + Discrete CUM time
 * - Rank: 实时（按 progress 排序）
 * - Time (CUM): 仅显示已完成圈的累计用时；未完成第1圈时用 “-”
 * - Laps: floor(progress)/total
 * - Finish: 完赛显示 🏁，否则 “—”
 * - 进度条实时（圈内按比例推进）
 * - CSV 自动识别（累计/每圈、秒/时间码、逗号/TAB）
 * - 速度最高 32x
 */

// ---------- Utils ----------
function secondsToClock(s) {
  const minutes = Math.floor(s / 60);
  const seconds = Math.floor(s % 60);
  const millis = Math.round((s - Math.floor(s)) * 1000);
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(
    2,
    "0"
  )}:${String(millis).padStart(3, "0")}`;
}

function splitRow(line) {
  if (line.includes(",")) return line.split(",").map((x) => x.trim());
  if (line.includes("\t")) return line.split("\t").map((x) => x.trim());
  return line.trim().split(/\s+/);
}

function parseTimeCellToSeconds(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;

  // 时间码：MM:SS(.ms) 或 MM:SS:ms
  if (s.includes(":")) {
    const parts = s.split(":").map((x) => x.trim());
    if (parts.length === 2) {
      // MM:SS(.ms)
      const m = parseInt(parts[0], 10);
      const sec = parseFloat(parts[1]);
      if (!isFinite(m) || !isFinite(sec)) return null;
      return m * 60 + sec;
    }
    if (parts.length === 3) {
      // MM:SS:ms（毫秒不足补0）
      const m = parseInt(parts[0], 10);
      const s2 = parseInt(parts[1], 10);
      let ms = parts[2].replace(/\D/g, "");
      if (!ms) ms = "0";
      if (ms.length < 3) ms = ms.padEnd(3, "0");
      const msNum = parseInt(ms, 10);
      if (!isFinite(m) || !isFinite(s2) || !isFinite(msNum)) return null;
      return m * 60 + s2 + msNum / 1000;
    }
  }

  // 纯数字（秒）
  const num = parseFloat(s);
  return isFinite(num) ? num : null;
}

function isMostlyIncreasing(arr) {
  let inc = 0,
    valid = 0;
  for (let i = 1; i < arr.length; i++) {
    if (arr[i] == null || arr[i - 1] == null) continue;
    valid++;
    if (arr[i] >= arr[i - 1]) inc++;
  }
  return valid > 0 && inc / valid >= 0.6;
}

function diffToLapTimes(cum) {
  const out = [];
  for (let i = 0; i < cum.length; i++) {
    if (cum[i] == null) {
      out.push(null);
      continue;
    }
    if (i === 0) out.push(cum[i]);
    else out.push(cum[i] - (cum[i - 1] ?? 0));
  }
  return out;
}

// 自动兼容 秒/时间码、累计/每圈、逗号/TAB
function parseFlexibleCSV(text) {
  const lines = text.trim().split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return { teams: [], laps: [], isCumulative: false };

  const header = splitRow(lines[0]);
  const teamNames = header.slice(1);

  // 收集有效圈数据（忽略 Total / Fastest 等）
  const dataRows = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitRow(lines[i]);
    const lapIdx = parseInt(cols[0], 10);
    if (!isFinite(lapIdx)) continue;
    dataRows.push(cols);
  }

  const laps = dataRows.map((r) => r[0]);
  const perTeamRaw = teamNames.map((name, colIdx) =>
    dataRows.map((row) => parseTimeCellToSeconds(row[colIdx + 1]))
  );

  const cumulativeVotes = perTeamRaw.reduce(
    (acc, seq) => acc + (isMostlyIncreasing(seq) ? 1 : 0),
    0
  );
  const isCumulative = cumulativeVotes > perTeamRaw.length / 2;

  const perTeamLapTimes = isCumulative
    ? perTeamRaw.map((seq) => diffToLapTimes(seq))
    : perTeamRaw;

  const teams = teamNames.map((name, idx) => ({
    name,
    lapTimes: perTeamLapTimes[idx].map((v) => (v == null ? 0 : v)),
  }));

  return { teams, laps, isCumulative };
}

function buildPrefixSums(lapTimes) {
  const out = [0];
  for (let i = 0; i < lapTimes.length; i++)
    out.push(out[out.length - 1] + lapTimes[i]);
  return out; // [0, L1, L1+L2, ...]
}

function getProgressAtTime(prefix, t) {
  // prefix: [0, L1, L1+L2, ...]
  const totalLaps = prefix.length - 1;
  if (t >= prefix[totalLaps]) return totalLaps; // 全部完成

  // lap 区间：prefix[i] <= t < prefix[i+1]
  let i = 0;
  while (i + 1 < prefix.length && prefix[i + 1] <= t) i++;
  const lapStart = prefix[i];
  const lapEnd = prefix[i + 1];
  const frac = (t - lapStart) / (lapEnd - lapStart);
  return i + frac; // i 已完成圈 + 当前圈比例
}

// 默认数据
const defaultCSV = `Lap,复旦大学,武汉理工,湖南大学,清华大学,吉林大学,海南大学,浙江大学
1,58.61,65.5,66.33,69.78,79.29,93.97,195.01
2,57.17,62.84,63.6,68.92,74.93,86.73,196.22
3,57.2,62.86,63.59,68.94,75.3,86.57,196.22
4,57.15,62.82,63.58,68.78,75.33,85.98,196.21
5,57.25,62.96,63.6,68.71,75.3,85.62,196.22
6,57.2,62.94,63.55,69.23,75.28,85.51,196.21
7,57.26,62.93,63.55,68.98,75.3,84.82,196.2
8,57.18,62.88,63.56,69.09,75.35,84.24,196.25
9,57.15,62.9,63.57,69.36,75.39,84.03,196.21
10,57.18,62.92,63.58,69.08,75.32,84.02,196.22`;

export default function RaceReplay() {
  const [csv, setCsv] = useState(defaultCSV);
  const { teams, isCumulative } = useMemo(
    () => parseFlexibleCSV(csv),
    [csv]
  );

  // 建模
  const teamModels = useMemo(
    () =>
      teams.map((t) => ({
        name: t.name,
        lapTimes: t.lapTimes,
        prefix: buildPrefixSums(t.lapTimes),
        totalTime: t.lapTimes.reduce((a, b) => a + b, 0),
        totalLaps: t.lapTimes.length,
      })),
    [teams]
  );

  const raceTotalTime = useMemo(
    () => Math.max(0, ...teamModels.map((t) => t.totalTime)),
    [teamModels]
  );

  // 播放状态
  const [time, setTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speed, setSpeed] = useState(1); // 0.25x .. 32x
  const rafRef = useRef(0);
  const lastTickRef = useRef(performance.now());

  useEffect(() => {
    if (!isPlaying) return;
    const tick = () => {
      const now = performance.now();
      const dt = (now - lastTickRef.current) / 1000;
      lastTickRef.current = now;
      setTime((t) => Math.min(t + dt * speed, raceTotalTime));
      rafRef.current = requestAnimationFrame(tick);
    };
    lastTickRef.current = performance.now();
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [isPlaying, speed, raceTotalTime]);

  useEffect(() => {
    if (time >= raceTotalTime) setIsPlaying(false);
  }, [time, raceTotalTime]);

  // 实时榜单：progress 实时；Time(CUM) 只显示已完成圈累计时间，否则 "-"
  const standings = useMemo(() => {
    return teamModels
      .map((t) => {
        const progress = getProgressAtTime(t.prefix, time);
        const lapsDone = Math.min(Math.floor(progress), t.totalLaps);
        const finished = time >= t.totalTime;
        const cumTime = lapsDone >= 1 ? t.prefix[lapsDone] : null; // 未完成第1圈时为 null
        const elapsed = Math.min(time, t.totalTime);
        return {
          name: t.name,
          progress,
          lapsDone,
          totalLaps: t.totalLaps,
          finished,
          cumTime,
          elapsed,
        };
      })
      .sort((a, b) => {
        // Rank：按 progress 降序；如相等，按 elapsed 升序
        if (b.progress !== a.progress) return b.progress - a.progress;
        return a.elapsed - b.elapsed;
      });
  }, [teamModels, time]);

  const handleFile = async (file) => {
    const text = await file.text();
    setCsv(text);
    setTime(0);
    setIsPlaying(false);
  };

  const quickSpeeds = [1, 2, 4, 8, 16, 32];

  return (
    <div className="min-h-screen w-screen bg-black text-white">
      <div className="mx-auto max-w-screen-xl px-4 sm:px-6 lg:px-8 py-6">
        {/* Header */}
        <div className="bg-red-600 rounded-2xl p-6 shadow-lg mb-6 flex items-center justify-between">
          <div>
            <div className="text-3xl font-extrabold tracking-tight">HITCH OPEN</div>
            <div className="opacity-90">复赛：仿真方程式赛道 — 实时排名 + 离散累计用时</div>
            <div className="text-xs mt-1 opacity-85">
              识别模式：{isCumulative ? "累计用时（已自动差分）" : "每圈用时"}
            </div>
          </div>
          <div className="text-right">
            <div className="text-sm opacity-80">Race Clock</div>
            <div className="text-2xl font-bold tabular-nums">{secondsToClock(time)}</div>
            <div className="text-xs opacity-70">Speed: {speed}x</div>
          </div>
        </div>

        {/* Controls */}
        <div className="grid md:grid-cols-3 gap-4 mb-6">
          {/* 输入 */}
          <div className="bg-zinc-900 rounded-2xl p-4 shadow">
            <div className="text-sm mb-2 opacity-80">① 粘贴或上传 CSV</div>
            <textarea
              className="w-full h-36 bg-zinc-950 rounded-lg p-3 font-mono text-sm border border-zinc-800 focus:outline-none focus:ring-2 focus:ring-red-500"
              value={csv}
              onChange={(e) => {
                setCsv(e.target.value);
                setTime(0);
                setIsPlaying(false);
              }}
            />
            <div className="mt-2 flex items-center gap-3">
              <label className="cursor-pointer text-sm bg-zinc-800 hover:bg-zinc-700 px-3 py-1.5 rounded-lg">
                上传 CSV
                <input
                  type="file"
                  accept=".csv,.txt"
                  className="hidden"
                  onChange={(e) => e.target.files?.[0] && handleFile(e.target.files[0])}
                />
              </label>
              <button
                className="text-sm bg-zinc-800 hover:bg-zinc-700 px-3 py-1.5 rounded-lg"
                onClick={() => {
                  setCsv(defaultCSV);
                  setTime(0);
                  setIsPlaying(false);
                }}
              >
                使用示例
              </button>
            </div>
            <div className="text-xs opacity-70 mt-2">
              支持：逗号/TAB 分隔；秒或时间码（01:05.500 / 01:05:500）；可识别累计用时并自动差分。
            </div>
          </div>

          {/* 播放控制 */}
          <div className="bg-zinc-900 rounded-2xl p-4 shadow flex flex-col justify-between">
            <div>
              <div className="text-sm mb-2 opacity-80">② 播放控制</div>
              <div className="flex gap-2 flex-wrap">
                <button
                  className={`px-4 py-2 rounded-xl font-semibold ${isPlaying ? "bg-zinc-700" : "bg-red-600 hover:bg-red-500"}`}
                  onClick={() => setIsPlaying((v) => !v)}
                >
                  {isPlaying ? "暂停" : "播放"}
                </button>
                <button
                  className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700"
                  onClick={() => {
                    setTime(0);
                    setIsPlaying(false);
                  }}
                >
                  重置
                </button>
                <button
                  className="px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700"
                  onClick={() => setTime((t) => Math.min(t + 1, raceTotalTime))}
                >
                  +1s 单步
                </button>
              </div>
            </div>
            <div className="mt-3">
              <div className="text-xs mb-1 opacity-70">速度（0.25x - 32x）</div>
              <input
                type="range"
                min={0.25}
                max={32}
                step={0.25}
                value={speed}
                onChange={(e) => setSpeed(parseFloat(e.target.value))}
                className="w-full"
              />
              <div className="flex gap-2 mt-2 flex-wrap">
                {[1, 2, 4, 8, 16, 32].map((v) => (
                  <button
                    key={v}
                    className={`px-2 py-1 rounded-lg text-xs ${speed === v ? "bg-red-600" : "bg-zinc-800 hover:bg-zinc-700"
                      }`}
                    onClick={() => setSpeed(v)}
                  >
                    {v}x
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 说明 */}
          <div className="bg-zinc-900 rounded-2xl p-4 shadow">
            <div className="text-sm mb-2 opacity-80">③ 说明</div>
            <ul className="text-sm space-y-1 opacity-90">
              <li>• Rank 实时按进度（完成圈数 + 当前圈比例）排序。</li>
              <li>• Time (CUM) 只显示已完成圈的累计用时；未完成第1圈显示 “-”。</li>
              <li>• Finish 完赛显示 🏁，未完赛显示 “—”。</li>
            </ul>
          </div>
        </div>

        {/* Leaderboard */}
        <div className="bg-zinc-950 rounded-2xl shadow overflow-hidden">
          <div className="grid grid-cols-12 px-4 py-3 text-xs uppercase tracking-wider bg-zinc-900/70 text-zinc-300">
            <div className="col-span-1">Rank</div>
            <div className="col-span-5">Team</div>
            <div className="col-span-2 text-right">Laps</div>
            <div className="col-span-2 text-right">Time (CUM)</div>
            <div className="col-span-2 text-right">Finish</div>
          </div>

          <AnimatePresence initial={false}>
            {standings.map((row, idx) => (
              <motion.div
                key={row.name}
                layout
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ type: "spring", stiffness: 500, damping: 40, mass: 0.6 }}
                className="grid grid-cols-12 items-center px-4 py-3 border-t border-zinc-900/60 hover:bg-zinc-900/30"
              >
                <div className="col-span-1 font-bold text-lg tabular-nums">{idx + 1}</div>
                <div className="col-span-5">
                  <div className="font-semibold">{row.name}</div>
                  <div className="h-2 bg-zinc-800 rounded-full mt-2">
                    <div
                      className="h-2 bg-red-500 rounded-full"
                      style={{ width: `${(row.progress / row.totalLaps) * 100}%` }}
                    />
                  </div>
                </div>
                <div className="col-span-2 text-right tabular-nums">
                  {Math.floor(row.progress)}/{row.totalLaps}
                </div>
                <div className="col-span-2 text-right tabular-nums">
                  {row.cumTime != null ? secondsToClock(row.cumTime) : "—"}
                </div>
                <div className="col-span-2 text-right">
                  {row.finished ? "🏁" : "—"}
                </div>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}