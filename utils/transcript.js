const { AttachmentBuilder } = require("discord.js");

/**
 * يجلب كل الرسائل في روم التذكرة (حتى 1000 رسالة) ويحولها لملف نصي
 */
async function buildTranscript(channel) {
  let allMessages = [];
  let lastId = null;

  while (allMessages.length < 1000) {
    const options = { limit: 100 };
    if (lastId) options.before = lastId;
    const batch = await channel.messages.fetch(options);
    if (batch.size === 0) break;
    allMessages.push(...batch.values());
    lastId = batch.last().id;
    if (batch.size < 100) break;
  }

  allMessages.reverse();

  const lines = [];
  lines.push(`ترانسكريبت التذكرة: #${channel.name}`);
  lines.push(`تاريخ الإغلاق: ${new Date().toLocaleString("ar-EG")}`);
  lines.push("=".repeat(60));
  lines.push("");

  for (const msg of allMessages) {
    const time = msg.createdAt.toLocaleString("ar-EG");
    const author = `${msg.author?.tag || "غير معروف"} (${msg.author?.id || "?"})`;
    let content = msg.content || "";
    if (msg.embeds?.length) content += ` [يحتوي Embed]`;
    if (msg.attachments?.size) {
      content += " " + [...msg.attachments.values()].map(a => `[مرفق: ${a.url}]`).join(" ");
    }
    lines.push(`[${time}] ${author}: ${content}`);
  }

  const buffer = Buffer.from(lines.join("\n"), "utf-8");
  return new AttachmentBuilder(buffer, { name: `transcript-${channel.name}.txt` });
}

module.exports = { buildTranscript };
