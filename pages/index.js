import { useState } from "react";
import { FOREMEN, FOUR_DAY_FOREMEN } from "../lib/jotform";

const FORM_LABELS = [
  "4@12 Daily Check-In",
  "Truck Pre & Post Trip",
  "Equipment Pre & Post Trip",
  "FLHA / Hazard Assessment",
];

const MANUAL_FORMS = ["Daily Job Notes", "Daily Job Photos"];
const MAX_DAYS = 5;

function getMonday(dateStr) {
  const d = new Date(dateStr + "T12:00:00Z");
  const day = d.getUTCDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setUTCDate(d.getUTCDate() + diff);
  return d.toISOString().split("T")[0];
}

function getWeekSpan(mondayStr) {
  // Mon - Sun, 7 days, so any day (including a Saturday) can be picked
  const days = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(mondayStr + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + i);
    days.push(d.toISOString().split("T")[0]);
  }
  return days;
}

function formatDayLabel(dateStr) {
  const d = new Date(dateStr + "T12:00:00Z");
  return d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
}

function formatSelectedLabel(dates) {
  if (dates.length === 0) return "";
  const sorted = [...dates].sort();
  const first = new Date(sorted[0] + "T12:00:00Z");
  const last = new Date(sorted[sorted.length - 1] + "T12:00:00Z");
  const opts = { month: "short", day: "numeric", timeZone: "UTC" };
  if (sorted.length === 1) return `${first.toLocaleDateString("en-US", opts)}, ${first.getUTCFullYear()}`;
  return `${first.toLocaleDateString("en-US", opts)} – ${last.toLocaleDateString("en-US", opts)}, ${first.getUTCFullYear()}`;
}

export default function Home() {
  const [foreman, setForeman] = useState("");
  const [weekStart, setWeekStart] = useState("");
  const [selectedDates, setSelectedDates] = useState([]);
  const [step, setStep] = useState("setup");
  const [fetchedData, setFetchedData] = useState(null);
  const [manualCounts, setManualCounts] = useState({});
  const [manualDaily, setManualDaily] = useState({});
  const [error, setError] = useState(null);
  const [manualFourDay, setManualFourDay] = useState(null);

  const isFourDay = manualFourDay !== null ? manualFourDay : FOUR_DAY_FOREMEN.includes(foreman);
  const showScheduleToggle = !FOUR_DAY_FOREMEN.includes(foreman) && foreman !== "";
  const monday = weekStart ? getMonday(weekStart) : null;
  const weekSpan = monday ? getWeekSpan(monday) : [];

  const sortedSelected = [...selectedDates].sort();
  const dayLabels = sortedSelected.map(formatDayLabel);
  const weekLabel = sortedSelected.length ? formatSelectedLabel(sortedSelected) : "";

  function applyDefaultDays(mondayStr, fourDay) {
    const span = getWeekSpan(mondayStr);
    const count = fourDay ? 4 : 5;
    setSelectedDates(span.slice(0, count));
  }

  function handleWeekStartChange(dateStr) {
    setWeekStart(dateStr);
    if (dateStr) {
      const m = getMonday(dateStr);
      applyDefaultDays(m, isFourDay);
    } else {
      setSelectedDates([]);
    }
  }

  function toggleDay(date, checked) {
    setSelectedDates(prev => {
      if (checked) {
        if (prev.includes(date)) return prev;
        if (prev.length >= MAX_DAYS) {
          setError(`You can only select up to ${MAX_DAYS} days.`);
          return prev;
        }
        setError(null);
        return [...prev, date];
      } else {
        return prev.filter(d => d !== date);
      }
    });
  }

  async function handleFetch() {
    setError(null);
    setStep("fetching");
    try {
      const res = await fetch("/api/scorecard-data", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ foreman, dates: sortedSelected }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Fetch failed");
      setFetchedData(data);

      const mc = {};
      const md = {};
      for (const label of MANUAL_FORMS) {
        mc[label] = "";
        md[label] = {};
        for (const d of sortedSelected) md[label][d] = false;
      }
      setManualCounts(mc);
      setManualDaily(md);
      setStep("manual");
    } catch (e) {
      setError(e.message);
      setStep("setup");
    }
  }

  async function handleGenerate() {
    setStep("generating");
    setError(null);
    try {
      const allForms = [];

      for (const label of FORM_LABELS) {
        const d = fetchedData.results[label];
        allForms.push({
          label,
          submitted: d.total,
          possible: d.possible,
          error: d.error || null,
        });
      }

      for (const label of MANUAL_FORMS) {
        const submitted = parseInt(manualCounts[label]) || 0;
        allForms.push({ label, submitted, possible: sortedSelected.length, error: null });
      }

      const dailyBreakdown = [];
      for (const label of FORM_LABELS) {
        const d = fetchedData.results[label];
        dailyBreakdown.push({
          label,
          days: sortedSelected.map(date => (d.dailyCounts[date] || 0) > 0),
        });
      }
      for (const label of MANUAL_FORMS) {
        dailyBreakdown.push({
          label,
          days: sortedSelected.map(date => manualDaily[label]?.[date] || false),
        });
      }

      const flags = [];
      for (const { label, submitted, possible } of allForms) {
        const missing = [];
        const idx = FORM_LABELS.indexOf(label);
        if (idx !== -1) {
          const d = fetchedData.results[label];
          sortedSelected.forEach((date, i) => {
            if ((d.dailyCounts[date] || 0) === 0) missing.push(dayLabels[i]);
          });
        } else {
          sortedSelected.forEach((date, i) => {
            if (!manualDaily[label]?.[date]) missing.push(dayLabels[i]);
          });
        }
        if (missing.length > 0 && missing.length < possible) {
          flags.push({ form: label, note: `Missing: ${missing.join(", ")}` });
        } else if (submitted === 0) {
          flags.push({ form: label, note: "No submissions in selected days." });
        }
      }

      const scheduleLabel = `${sortedSelected.length} day${sortedSelected.length === 1 ? "" : "s"} selected`;

      const res = await fetch("/api/generate-pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          foreman,
          scheduleLabel,
          weekLabel,
          workingDays: sortedSelected.length,
          forms: allForms,
          dailyBreakdown,
          flags,
          dayLabels,
        }),
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "PDF generation failed");
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${foreman.replace(/ /g, "_")}_Scorecard.pdf`;
      a.click();
      URL.revokeObjectURL(url);
      setStep("done");
    } catch (e) {
      setError(e.message);
      setStep("manual");
    }
  }

  function resetForm() {
    setForeman("");
    setWeekStart("");
    setSelectedDates([]);
    setStep("setup");
    setFetchedData(null);
    setManualCounts({});
    setManualDaily({});
    setManualFourDay(null);
    setError(null);
  }

  return (
    <div style={{ minHeight: "100vh", background: "#f4f7f1", fontFamily: "system-ui, sans-serif" }}>
      <div style={{ background: "#2D5016", padding: "20px 32px", display: "flex", alignItems: "center", gap: 16 }}>
        <div>
          <div style={{ color: "white", fontWeight: 800, fontSize: 22, letterSpacing: 1 }}>LYONS</div>
          <div style={{ color: "#a8c98a", fontSize: 10, letterSpacing: 2 }}>LANDSCAPING</div>
        </div>
        <div style={{ borderLeft: "1px solid #4a7c28", height: 36, marginLeft: 8 }} />
        <div style={{ color: "white", fontSize: 16, fontWeight: 600 }}>Foreman Scorecard Generator</div>
      </div>

      <div style={{ maxWidth: 720, margin: "40px auto", padding: "0 20px" }}>

        {step === "setup" && (
          <div style={{ background: "white", borderRadius: 10, padding: 32, boxShadow: "0 1px 4px rgba(0,0,0,0.08)" }}>
            <h2 style={{ margin: "0 0 24px", color: "#2D5016", fontSize: 18 }}>Generate Scorecard</h2>

            <label style={labelStyle}>Foreman</label>
            <select
              value={foreman}
              onChange={e => {
                setForeman(e.target.value);
                setManualFourDay(null);
                if (monday) applyDefaultDays(monday, FOUR_DAY_FOREMEN.includes(e.target.value));
              }}
              style={selectStyle}
            >
              <option value="">— Select foreman —</option>
              {FOREMEN.map(f => <option key={f} value={f}>{f}</option>)}
            </select>

            {showScheduleToggle && (
              <div style={{ marginTop: 16, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: "#2D5016" }}>Default schedule:</span>
                <button
                  onClick={() => { setManualFourDay(false); if (monday) applyDefaultDays(monday, false); }}
                  style={{ ...scheduleBtn, background: !isFourDay ? "#2D5016" : "white", color: !isFourDay ? "white" : "#2D5016" }}
                >5-day (Mon–Fri)</button>
                <button
                  onClick={() => { setManualFourDay(true); if (monday) applyDefaultDays(monday, true); }}
                  style={{ ...scheduleBtn, background: isFourDay ? "#2D5016" : "white", color: isFourDay ? "white" : "#2D5016" }}
                >4-day (Mon–Thu)</button>
              </div>
            )}

            <label style={{ ...labelStyle, marginTop: 20 }}>Pick any day in the week to cover</label>
            <input
              type="date"
              value={weekStart}
              onChange={e => handleWeekStartChange(e.target.value)}
              style={inputStyle}
            />

            {weekSpan.length > 0 && (
              <div style={{ marginTop: 16 }}>
                <div style={{ fontSize: 13, fontWeight: 600, color: "#2D5016", marginBottom: 8 }}>
                  Select the days to include (max {MAX_DAYS}) — {selectedDates.length}/{MAX_DAYS} selected
                </div>
                <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                  {weekSpan.map(date => {
                    const checked = selectedDates.includes(date);
                    const disableUnchecked = !checked && selectedDates.length >= MAX_DAYS;
                    return (
                      <label
                        key={date}
                        style={{
                          display: "flex", alignItems: "center", gap: 6, fontSize: 13,
                          padding: "8px 12px", borderRadius: 6,
                          border: `1px solid ${checked ? "#2D5016" : "#ddd"}`,
                          background: checked ? "#eaf3e1" : "white",
                          color: disableUnchecked ? "#bbb" : "#2D5016",
                          cursor: disableUnchecked ? "not-allowed" : "pointer",
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={disableUnchecked}
                          onChange={e => toggleDay(date, e.target.checked)}
                        />
                        {formatDayLabel(date)}
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {weekLabel && (
              <div style={{ marginTop: 12, padding: "10px 14px", background: "#f2f7ee", borderRadius: 6, fontSize: 13, color: "#3A6620" }}>
                <strong>Covering:</strong> {dayLabels.join(", ")}
              </div>
            )}

            {error && <div style={errorStyle}>{error}</div>}

            <button
              onClick={handleFetch}
              disabled={!foreman || selectedDates.length === 0}
              style={{ ...btnStyle, marginTop: 28, opacity: (!foreman || selectedDates.length === 0) ? 0.5 : 1 }}
            >
              Pull JotForm Data →
            </button>
          </div>
        )}

        {step === "fetching" && (
          <div style={{ background: "white", borderRadius: 10, padding: 48, textAlign: "center", boxShadow: "0 1px 4px rgba(0,0,0,0.08)" }}>
            <div style={{ fontSize: 32, marginBottom: 16 }}>⏳</div>
            <div style={{ color: "#2D5016", fontWeight: 600, fontSize: 16 }}>Pulling data from JotForm…</div>
            <div style={{ color: "#666", fontSize: 13, marginTop: 8 }}>This usually takes 10–30 seconds</div>
          </div>
        )}

        {step === "manual" && fetchedData && (
          <div style={{ background: "white", borderRadius: 10, padding: 32, boxShadow: "0 1px 4px rgba(0,0,0,0.08)" }}>
            <h2 style={{ margin: "0 0 6px", color: "#2D5016", fontSize: 18 }}>Review & Complete</h2>
            <p style={{ margin: "0 0 24px", color: "#666", fontSize: 13 }}>{foreman} · {weekLabel}</p>

            <h3 style={subheadStyle}>Auto-Pulled from JotForm</h3>
            <p style={{ fontSize: 11, color: "#888", margin: "-6px 0 12px" }}>Capped at 1 submission per form per day</p>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13, marginBottom: 24 }}>
              <thead>
                <tr style={{ background: "#2D5016", color: "white" }}>
                  <th style={thStyle}>Form</th>
                  {dayLabels.map(d => <th key={d} style={thStyle}>{d}</th>)}
                  <th style={thStyle}>Total</th>
                </tr>
              </thead>
              <tbody>
                {FORM_LABELS.map((label, i) => {
                  const d = fetchedData.results[label];
                  return (
                    <tr key={label} style={{ background: i % 2 === 0 ? "#f2f7ee" : "white" }}>
                      <td style={tdStyle}>{label}{d.error ? " ⚠️" : ""}</td>
                      {sortedSelected.map(date => (
                        <td key={date} style={{ ...tdStyle, textAlign: "center" }}>
                          {d.error ? "—" : ((d.dailyCounts[date] || 0) > 0 ? "✓" : "✗")}
                        </td>
                      ))}
                      <td style={{ ...tdStyle, textAlign: "center", fontWeight: 600 }}>
                        {d.error ? "ERR" : `${d.total}/${d.possible}`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            <h3 style={subheadStyle}>Enter Manually</h3>
            <p style={{ fontSize: 12, color: "#888", margin: "0 0 12px" }}>Check each day the form was submitted</p>

            {MANUAL_FORMS.map(label => (
              <div key={label} style={{ marginBottom: 20, padding: "14px 16px", background: "#f9fdf7", borderRadius: 8, border: "1px solid #d8ebc8" }}>
                <div style={{ fontWeight: 600, fontSize: 13, color: "#2D5016", marginBottom: 10 }}>{label}</div>
                <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                  {sortedSelected.map((date, i) => (
                    <label key={date} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={manualDaily[label]?.[date] || false}
                        onChange={e => {
                          setManualDaily(prev => ({
                            ...prev,
                            [label]: { ...prev[label], [date]: e.target.checked }
                          }));
                          const newDays = { ...(manualDaily[label] || {}), [date]: e.target.checked };
                          const total = Object.values(newDays).filter(Boolean).length;
                          setManualCounts(prev => ({ ...prev, [label]: String(total) }));
                        }}
                      />
                      {dayLabels[i]}
                    </label>
                  ))}
                </div>
                <div style={{ fontSize: 11, color: "#888", marginTop: 8 }}>
                  Total: {Object.values(manualDaily[label] || {}).filter(Boolean).length}/{sortedSelected.length}
                </div>
              </div>
            ))}

            {error && <div style={errorStyle}>{error}</div>}

            <div style={{ display: "flex", gap: 12, marginTop: 8 }}>
              <button onClick={resetForm} style={secondaryBtnStyle}>← Start Over</button>
              <button onClick={handleGenerate} style={btnStyle}>Generate PDF ↓</button>
            </div>
          </div>
        )}

        {step === "generating" && (
          <div style={{ background: "white", borderRadius: 10, padding: 48, textAlign: "center", boxShadow: "0 1px 4px rgba(0,0,0,0.08)" }}>
            <div style={{ fontSize: 32, marginBottom: 16 }}>📄</div>
            <div style={{ color: "#2D5016", fontWeight: 600, fontSize: 16 }}>Generating PDF…</div>
          </div>
        )}

        {step === "done" && (
          <div style={{ background: "white", borderRadius: 10, padding: 48, textAlign: "center", boxShadow: "0 1px 4px rgba(0,0,0,0.08)" }}>
            <div style={{ fontSize: 40, marginBottom: 16 }}>✅</div>
            <div style={{ color: "#2D5016", fontWeight: 700, fontSize: 18, marginBottom: 8 }}>Scorecard Downloaded</div>
            <div style={{ color: "#666", fontSize: 14, marginBottom: 28 }}>{foreman} · {weekLabel}</div>
            <button onClick={resetForm} style={btnStyle}>Generate Another →</button>
          </div>
        )}
      </div>
    </div>
  );
}

const labelStyle = { display: "block", fontSize: 13, fontWeight: 600, color: "#2D5016", marginBottom: 6 };
const selectStyle = { width: "100%", padding: "10px 12px", borderRadius: 6, border: "1px solid #ccc", fontSize: 14, background: "white" };
const inputStyle = { width: "100%", padding: "10px 12px", borderRadius: 6, border: "1px solid #ccc", fontSize: 14, boxSizing: "border-box" };
const btnStyle = { background: "#2D5016", color: "white", border: "none", borderRadius: 6, padding: "12px 24px", fontSize: 14, fontWeight: 600, cursor: "pointer" };
const secondaryBtnStyle = { background: "white", color: "#2D5016", border: "1px solid #2D5016", borderRadius: 6, padding: "12px 24px", fontSize: 14, fontWeight: 600, cursor: "pointer" };
const scheduleBtn = { border: "1px solid #2D5016", borderRadius: 6, padding: "6px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer" };
const errorStyle = { marginTop: 12, padding: "10px 14px", background: "#fdf2f2", border: "1px solid #f0c0c0", borderRadius: 6, color: "#c0392b", fontSize: 13 };
const subheadStyle = { fontSize: 13, fontWeight: 700, color: "#2D5016", textTransform: "uppercase", letterSpacing: 0.5, margin: "0 0 12px", borderBottom: "2px solid #e8f2e0", paddingBottom: 6 };
const thStyle = { padding: "8px 10px", textAlign: "left", fontWeight: 600, fontSize: 12 };
const tdStyle = { padding: "7px 10px", fontSize: 12, borderBottom: "1px solid #eee" };
