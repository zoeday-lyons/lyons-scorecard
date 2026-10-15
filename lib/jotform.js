const API_KEY = process.env.JOTFORM_API_KEY;
const BASE = "https://api.jotform.com";

export const FORMS = {
  "4@12 Daily Check-In":        "252195864467066",
  "Truck Pre & Post Trip":      "252056379855064",
  "Equipment Pre & Post Trip":  "252056852468262",
  "FLHA / Hazard Assessment":   "252055853997067",
};

export const FOREMEN = [
  "Andrew Hurley",
  "Charlie Kinloch",
  "Chris Schiewe",
  "Josh Araujo",
  "Marcus Harder",
  "Mark Walz",
  "Matthew Slinn",
  "Patrick Breault",
  "Scott Drennan",
];

export const FOUR_DAY_FOREMEN = ["Charlie Kinloch", "Matthew Slinn"];

async function fetchAllSubmissions(formId, startDate, endDate) {
  const allSubs = [];
  let offset = 0;
  const limit = 1000;
  const filterObj = {
    "created_at:gte": `${startDate} 00:00:00`,
    "created_at:lte": `${endDate} 23:59:59`,
  };
  const filterStr = encodeURIComponent(JSON.stringify(filterObj));
  while (true) {
    const url = `${BASE}/form/${formId}/submissions?apiKey=${API_KEY}&limit=${limit}&offset=${offset}&filter=${filterStr}`;
    const res = await fetch(url);
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`JotForm API error ${res.status} for form ${formId}: ${text}`);
    }
    const data = await res.json();
    const subs = data.content || [];
    allSubs.push(...subs);
    if (subs.length < limit) break;
    offset += limit;
  }
  return allSubs;
}

function getForemanName(submission) {
  const answers = submission.answers || {};
  for (const key of Object.keys(answers)) {
    const field = answers[key];
    const fieldName = (field.name || "").toLowerCase();
    const fieldText = (field.text || "").toLowerCase();
    if (fieldName.includes("foreman") || fieldText.includes("foreman")) {
      const answer = field.answer;
      if (typeof answer === "string") return answer.trim();
      if (answer && typeof answer === "object") {
        return ((answer.first || "") + " " + (answer.last || "")).trim();
      }
    }
  }
  return null;
}

function getSubmissionDate(submission) {
  return submission.created_at?.split(" ")[0] || null;
}

/**
 * Pull scorecard data for a specific, possibly non-consecutive, set of dates.
 * Each form's daily count is capped at 1 per day so duplicate/extra same-day
 * submissions (e.g. a foreman filing two pre-trips in one day) can't inflate
 * the total beyond "did they submit this form that day: yes/no".
 *
 * @param {string} foreman
 * @param {string[]} dates - array of "YYYY-MM-DD" strings, any days, max 5
 */
export async function fetchScorecardData(foreman, dates) {
  if (!Array.isArray(dates) || dates.length === 0) {
    throw new Error("dates must be a non-empty array of YYYY-MM-DD strings");
  }

  const sortedDates = [...dates].sort();
  const startDate = sortedDates[0];
  const endDate = sortedDates[sortedDates.length - 1];
  const possible = dates.length;

  const results = {};
  for (const [formLabel, formId] of Object.entries(FORMS)) {
    const dailyCounts = {};
    for (const d of dates) dailyCounts[d] = 0;
    let error = null;
    try {
      const subs = await fetchAllSubmissions(formId, startDate, endDate);
      for (const sub of subs) {
        const name = getForemanName(sub);
        if (!name) continue;
        if (name.toLowerCase() !== foreman.toLowerCase()) continue;
        const date = getSubmissionDate(sub);
        if (date && dailyCounts.hasOwnProperty(date)) {
          dailyCounts[date] = 1; // capped: one submission or ten, still counts once
        }
      }
    } catch (e) {
      error = e.message;
    }
    results[formLabel] = {
      dailyCounts,
      total: Object.values(dailyCounts).reduce((a, b) => a + b, 0),
      possible,
      error,
    };
  }
  return { results, dates };
}
