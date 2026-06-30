require("dotenv").config();
const { REST, Routes, SlashCommandBuilder, PermissionFlagsBits } = require("discord.js");

const commands = [
  new SlashCommandBuilder()
    .setName("setup-panel")
    .setDescription("نشر لوحة فتح التذاكر في هذا الروم (للإدارة فقط)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),

  new SlashCommandBuilder()
    .setName("close")
    .setDescription("إغلاق التذكرة الحالية"),

  new SlashCommandBuilder()
    .setName("claim")
    .setDescription("استلام التذكرة الحالية (لفريق الدعم)"),

  new SlashCommandBuilder()
    .setName("unclaim")
    .setDescription("إلغاء استلام التذكرة الحالية"),

  new SlashCommandBuilder()
    .setName("add")
    .setDescription("إضافة عضو إلى التذكرة الحالية")
    .addUserOption(opt =>
      opt.setName("member").setDescription("العضو المراد إضافته").setRequired(true)),

  new SlashCommandBuilder()
    .setName("remove")
    .setDescription("إزالة عضو من التذكرة الحالية")
    .addUserOption(opt =>
      opt.setName("member").setDescription("العضو المراد إزالته").setRequired(true)),

  new SlashCommandBuilder()
    .setName("rename")
    .setDescription("إعادة تسمية روم التذكرة الحالية")
    .addStringOption(opt =>
      opt.setName("name").setDescription("الاسم الجديد").setRequired(true)),

  new SlashCommandBuilder()
    .setName("ticket-stats")
    .setDescription("عرض إحصائيات نظام التذاكر"),

  new SlashCommandBuilder()
    .setName("blacklist")
    .setDescription("إدارة القائمة السوداء لنظام التذاكر")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addSubcommand(sub =>
      sub.setName("add")
        .setDescription("منع عضو من فتح تذاكر")
        .addUserOption(o => o.setName("member").setDescription("العضو").setRequired(true))
        .addStringOption(o => o.setName("reason").setDescription("سبب الحظر").setRequired(false)))
    .addSubcommand(sub =>
      sub.setName("remove")
        .setDescription("إزالة عضو من القائمة السوداء")
        .addUserOption(o => o.setName("member").setDescription("العضو").setRequired(true)))
    .addSubcommand(sub =>
      sub.setName("list")
        .setDescription("عرض كل الأعضاء الممنوعين من فتح تذاكر"))
].map(c => c.toJSON());

const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);

(async () => {
  try {
    console.log("⏳ جاري تسجيل الأوامر...");
    await rest.put(
      Routes.applicationGuildCommands(process.env.CLIENT_ID, process.env.GUILD_ID),
      { body: commands }
    );
    console.log("✅ تم تسجيل جميع الأوامر بنجاح على سيرفر RM|ROBMIN.");
  } catch (err) {
    console.error("❌ خطأ أثناء تسجيل الأوامر:", err);
  }
})();