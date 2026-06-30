const fs = require("fs");
const path = require("path");

const DATA_PATH = path.join(__dirname, "..", "data.json");

function defaultData() {
  return { ticketCounter: 0, blacklist: {}, ratings: [] };
}

function loadData() {
  if (!fs.existsSync(DATA_PATH)) {
    const initial = defaultData();
    fs.writeFileSync(DATA_PATH, JSON.stringify(initial, null, 2));
    return initial;
  }
  try {
    const data = JSON.parse(fs.readFileSync(DATA_PATH, "utf8"));
    if (!data.blacklist) data.blacklist = {};
    if (!data.ratings) data.ratings = [];
    if (typeof data.ticketCounter !== "number") data.ticketCounter = 0;
    return data;
  } catch (e) {
    return defaultData();
  }
}

function saveData(data) {
  fs.writeFileSync(DATA_PATH, JSON.stringify(data, null, 2));
}

function nextTicketNumber() {
  const data = loadData();
  data.ticketCounter = (data.ticketCounter || 0) + 1;
  saveData(data);
  return data.ticketCounter;
}

// ---------- القائمة السوداء ----------

function isBlacklisted(userId) {
  const data = loadData();
  return data.blacklist[userId] || null;
}

function addBlacklist(userId, reason, byId) {
  const data = loadData();
  data.blacklist[userId] = { reason: reason || "غير محدد", by: byId, at: new Date().toISOString() };
  saveData(data);
}

function removeBlacklist(userId) {
  const data = loadData();
  const existed = !!data.blacklist[userId];
  delete data.blacklist[userId];
  saveData(data);
  return existed;
}

function listBlacklist() {
  const data = loadData();
  return data.blacklist;
}

// ---------- التقييمات ----------

function addRating(rating) {
  const data = loadData();
  data.ratings.push(rating);
  saveData(data);
}

function ratingStats() {
  const data = loadData();
  const ratings = data.ratings || [];
  if (ratings.length === 0) return { count: 0, average: 0 };
  const sum = ratings.reduce((acc, r) => acc + Number(r.stars || 0), 0);
  return { count: ratings.length, average: (sum / ratings.length).toFixed(2) };
}

module.exports = {
  loadData,
  saveData,
  nextTicketNumber,
  isBlacklisted,
  addBlacklist,
  removeBlacklist,
  listBlacklist,
  addRating,
  ratingStats,
};
