import { fetchScorecardData } from "../../lib/jotform";

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  const { foreman, dates } = req.body;

  if (!foreman || !Array.isArray(dates) || dates.length === 0) {
    return res.status(400).json({ error: "Missing foreman or dates (non-empty array required)" });
  }
  if (dates.length > 5) {
    return res.status(400).json({ error: "A maximum of 5 days can be selected" });
  }

  try {
    const data = await fetchScorecardData(foreman, dates);
    res.status(200).json(data);
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
}
