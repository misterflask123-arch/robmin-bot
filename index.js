require("dotenv").config();
const {
  Client,
  GatewayIntentBits,
  Partials,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  StringSelectMenuBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  PermissionFlagsBits,
  ChannelType,
} = require("discord.js");

const config = require("./config.json");
const {
  nextTicketNumber,
  loadData,
  isBlacklisted,
  addBlacklist,
  removeBlacklist,
  listBlacklist,
  addRating,
  ratingStats,
} = require("./utils/storage");
const { buildTranscript } = require("./utils/transcript");

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.GuildMembers,
    GatewayIntentBits.MessageContent,
  ],
  partials: [Partials.Channel],
});

// آخر نشاط لكل روم تذكرة (لميزة الإغلاق التلقائي عند عدم الرد)
const lastActivityMap = new Map();

// ---------- أدوات مساعدة ----------

function baseEmbed() {
  return new EmbedBuilder()
    .setColor(config.embedColor)
    .setFooter({ text: config.footerText, iconURL: client.user?.displayAvatarURL() })
    .setTimestamp();
}

function isSupportOrAdmin(member) {
  const ids = [...(config.supportRoleIds || []), ...(config.adminRoleIds || [])];
  return member.roles.cache.some(r => ids.includes(r.id)) ||
    member.permissions.has(PermissionFlagsBits.Administrator);
}

function isAdmin(member) {
  return member.roles.cache.some(r => (config.adminRoleIds || []).includes(r.id)) ||
    member.permissions.has(PermissionFlagsBits.Administrator) ||
    member.permissions.has(PermissionFlagsBits.ManageGuild);
}

async function logAction(guild, embed) {
  if (!guild || !config.logChannelId || config.logChannelId.startsWith("ضع_")) return;
  const ch = guild.channels.cache.get(config.logChannelId);
  if (ch) ch.send({ embeds: [embed] }).catch(() => {});
}

function parseTopic(topic) {
  // الصيغة: owner:ID|type:TYPE|claimed:NONE|num:NUMBER|priority:LEVEL
  const result = { owner: null, type: null, claimed: null, num: null, priority: null };
  if (!topic) return result;
  topic.split("|").forEach(part => {
    const [k, v] = part.split(":");
    if (k === "owner") result.owner = v;
    if (k === "type") result.type = v;
    if (k === "claimed") result.claimed = v;
    if (k === "num") result.num = v;
    if (k === "priority") result.priority = v;
  });
  return result;
}

function buildTopic({ owner, type, claimed, num, priority }) {
  return `owner:${owner}|type:${type}|claimed:${claimed || "none"}|num:${num}|priority:${priority || "low"}`;
}

function findExistingTicket(guild, userId) {
  const channels = guild.channels.cache.filter(c => c.parentId === config.ticketCategoryId);
  for (const ch of channels.values()) {
    const t = parseTopic(ch.topic);
    if (t.owner === userId) return ch;
  }
  return null;
}

// ---------- لوحة التذاكر ----------

function buildPanelEmbed(guild) {
  return baseEmbed()
    .setTitle(config.panel.title)
    .setDescription(config.panel.description)
    .setThumbnail(guild.iconURL({ size: 256 }) || null);
}

function buildTypeButtonRows() {
  const rows = [];
  let current = new ActionRowBuilder();
  config.ticketTypes.forEach((t, i) => {
    if (i > 0 && i % 5 === 0) {
      rows.push(current);
      current = new ActionRowBuilder();
    }
    current.addComponents(
      new ButtonBuilder()
        .setCustomId(`open_ticket_type_${t.id}`)
        .setLabel(t.label)
        .setEmoji(t.emoji)
        .setStyle(ButtonStyle.Primary)
    );
  });
  rows.push(current);
  return rows;
}

function buildPrioritySelectRow(typeId) {
  const select = new StringSelectMenuBuilder()
    .setCustomId(`select_priority::${typeId}`)
    .setPlaceholder("اختر أولوية التذكرة...")
    .addOptions(
      config.priorityLevels.map(p => ({
        label: p.label,
        value: p.id,
        emoji: p.emoji,
      }))
    );
  return new ActionRowBuilder().addComponents(select);
}

function buildTicketModal(typeId, priorityId) {
  const type = config.ticketTypes.find(t => t.id === typeId);
  const modal = new ModalBuilder()
    .setCustomId(`ticket_modal::${typeId}::${priorityId}`)
    .setTitle(`فتح تذكرة - ${type ? type.label : ""}`.slice(0, 45));

  const subject = new TextInputBuilder()
    .setCustomId("subject")
    .setLabel("الموضوع باختصار")
    .setStyle(TextInputStyle.Short)
    .setRequired(true)
    .setMaxLength(100);

  const description = new TextInputBuilder()
    .setCustomId("description")
    .setLabel("اشرح مشكلتك أو طلبك بالتفصيل")
    .setStyle(TextInputStyle.Paragraph)
    .setRequired(true)
    .setMaxLength(1000);

  modal.addComponents(
    new ActionRowBuilder().addComponents(subject),
    new ActionRowBuilder().addComponents(description)
  );
  return modal;
}

function buildTicketControlRow(claimed) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("claim_ticket")
      .setLabel(claimed ? "تم الاستلام" : "استلام")
      .setEmoji("🙋")
      .setStyle(ButtonStyle.Secondary)
      .setDisabled(!!claimed),
    new ButtonBuilder()
      .setCustomId("close_ticket")
      .setLabel("إغلاق التذكرة")
      .setEmoji("🔒")
      .setStyle(ButtonStyle.Danger)
  );
}

function buildConfirmCloseRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId("confirm_close")
      .setLabel("تأكيد الإغلاق")
      .setEmoji("✅")
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId("cancel_close")
      .setLabel("إلغاء")
      .setEmoji("✖️")
      .setStyle(ButtonStyle.Secondary)
  );
}

function buildRatingRow(ticketNum, claimedBy) {
  return new ActionRowBuilder().addComponents(
    [1, 2, 3, 4, 5].map(n =>
      new ButtonBuilder()
        .setCustomId(`rate_${n}_${ticketNum}_${claimedBy || "none"}`)
        .setLabel(`${n} ⭐`)
        .setStyle(ButtonStyle.Secondary)
    )
  );
}

// ---------- إنشاء التذكرة ----------

async function createTicketChannel(guild, member, typeId, priorityId, subject, description) {
  const type = config.ticketTypes.find(t => t.id === typeId) || { id: typeId, label: typeId, emoji: "🎫" };
  const priority = config.priorityLevels.find(p => p.id === priorityId) || config.priorityLevels[0];
  const num = nextTicketNumber();
  const paddedNum = String(num).padStart(4, "0");
  const channelName = `${priority.emoji}${type.emoji}┃${type.id}-${paddedNum}`;

  const overwrites = [
    { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
    {
      id: member.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles,
      ],
    },
    {
      id: client.user.id,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ManageChannels,
        PermissionFlagsBits.ManageMessages,
        PermissionFlagsBits.ReadMessageHistory,
      ],
    },
  ];

  for (const roleId of config.supportRoleIds || []) {
    if (!roleId || roleId.startsWith("ضع_")) continue;
    overwrites.push({
      id: roleId,
      allow: [
        PermissionFlagsBits.ViewChannel,
        PermissionFlagsBits.SendMessages,
        PermissionFlagsBits.ReadMessageHistory,
        PermissionFlagsBits.AttachFiles,
      ],
    });
  }

  const channel = await guild.channels.create({
    name: channelName,
    type: ChannelType.GuildText,
    parent: config.ticketCategoryId && !config.ticketCategoryId.startsWith("ضع_") ? config.ticketCategoryId : undefined,
    topic: buildTopic({ owner: member.id, type: typeId, claimed: "none", num: paddedNum, priority: priorityId }),
    permissionOverwrites: overwrites,
  });

  lastActivityMap.set(channel.id, Date.now());

  const welcomeEmbed = baseEmbed()
    .setTitle(`${type.emoji} تذكرة جديدة #${paddedNum}`)
    .setDescription(
      `مرحبًا ${member}، شكرًا لتواصلك مع **${config.serverName}**.\nسيقوم أحد أعضاء فريق الدعم بالرد عليك في أقرب وقت.`
    )
    .addFields(
      { name: "📂 النوع", value: type.label, inline: true },
      { name: "👤 صاحب التذكرة", value: `${member}`, inline: true },
      { name: `${priority.emoji} الأولوية`, value: priority.label, inline: true },
      { name: "🕓 الحالة", value: "بانتظار الاستلام", inline: true },
      { name: "📝 الموضوع", value: subject || "—" },
      { name: "📄 الوصف", value: description || "—" }
    );

  const mentionRoles = (config.supportRoleIds || [])
    .filter(id => id && !id.startsWith("ضع_"))
    .map(id => `<@&${id}>`)
    .join(" ");

  await channel.send({
    content: `${member} ${mentionRoles}`.trim(),
    embeds: [welcomeEmbed],
    components: [buildTicketControlRow(false)],
  });

  await logAction(
    guild,
    baseEmbed()
      .setTitle("📩 تذكرة جديدة")
      .setColor(config.successColor)
      .addFields(
        { name: "الرقم", value: `#${paddedNum}`, inline: true },
        { name: "النوع", value: type.label, inline: true },
        { name: "الأولوية", value: priority.label, inline: true },
        { name: "صاحب التذكرة", value: `${member} (${member.id})`, inline: true },
        { name: "الروم", value: `${channel}`, inline: true }
      )
  );

  return channel;
}

// ---------- إغلاق التذكرة ----------

async function closeTicket(channel, closedBy) {
  const topicInfo = parseTopic(channel.topic);
  const ownerId = topicInfo.owner;

  const transcript = await buildTranscript(channel).catch(() => null);

  if (transcript && config.transcriptChannelId && !config.transcriptChannelId.startsWith("ضع_")) {
    const tch = channel.guild.channels.cache.get(config.transcriptChannelId);
    if (tch) {
      await tch.send({
        embeds: [
          baseEmbed()
            .setTitle("🗂️ ترانسكريبت تذكرة مغلقة")
            .addFields(
              { name: "الروم", value: `#${channel.name}`, inline: true },
              { name: "أغلقها", value: `${closedBy}`, inline: true }
            ),
        ],
        files: [transcript],
      }).catch(() => {});
    }
  }

  if (ownerId) {
    try {
      const ownerUser = await client.users.fetch(ownerId);
      const dmEmbed = baseEmbed()
        .setTitle(`تم إغلاق تذكرتك في ${config.serverName}`)
        .setDescription("شكرًا لتواصلك معنا، نتمنى أن نكون قد ساعدناك بالشكل المطلوب.");
      const dmPayload = { embeds: [dmEmbed] };
      if (transcript) dmPayload.files = [transcript];
      await ownerUser.send(dmPayload);

      if (config.ratingEnabled) {
        await ownerUser.send({
          embeds: [
            baseEmbed()
              .setTitle("📊 قيّم تجربتك مع الدعم")
              .setDescription(`كيف كانت تجربتك في تذكرة #${topicInfo.num}؟ تقييمك يساعدنا نتحسن.`),
          ],
          components: [buildRatingRow(topicInfo.num, topicInfo.claimed)],
        }).catch(() => {});
      }
    } catch (e) {
      // المستخدم مغلق الخاص أو غادر السيرفر - نتجاهل بصمت
    }
  }

  await logAction(
    channel.guild,
    baseEmbed()
      .setTitle("🔒 تم إغلاق تذكرة")
      .setColor(config.dangerColor)
      .addFields(
        { name: "الروم", value: `#${channel.name}`, inline: true },
        { name: "أغلقها", value: `${closedBy}`, inline: true }
      )
  );

  lastActivityMap.delete(channel.id);

  const countdown = config.autoDeleteAfterCloseSeconds || 8;
  await channel.send(`🔒 سيتم حذف هذه التذكرة خلال **${countdown}** ثوانٍ...`).catch(() => {});

  setTimeout(() => {
    channel.delete().catch(() => {});
  }, countdown * 1000);
}

// ---------- الإغلاق التلقائي عند عدم النشاط ----------

async function initActivityMap(guild) {
  if (!config.ticketCategoryId || config.ticketCategoryId.startsWith("ضع_")) return;
  const channels = guild.channels.cache.filter(
    c => c.parentId === config.ticketCategoryId && c.type === ChannelType.GuildText
  );
  for (const ch of channels.values()) {
    try {
      const msgs = await ch.messages.fetch({ limit: 1 });
      const last = msgs.first();
      lastActivityMap.set(ch.id, last ? last.createdTimestamp : ch.createdTimestamp);
    } catch (e) {
      lastActivityMap.set(ch.id, Date.now());
    }
  }
}

function startAutoCloseChecker() {
  if (!config.autoClose?.enabled) return;
  const intervalMs = (config.autoClose.checkIntervalMinutes || 30) * 60 * 1000;
  setInterval(async () => {
    const guild = client.guilds.cache.get(process.env.GUILD_ID);
    if (!guild || !config.ticketCategoryId || config.ticketCategoryId.startsWith("ضع_")) return;

    const thresholdMs = (config.autoClose.inactivityHours || 24) * 60 * 60 * 1000;
    const channels = guild.channels.cache.filter(
      c => c.parentId === config.ticketCategoryId && c.type === ChannelType.GuildText
    );

    for (const ch of channels.values()) {
      const last = lastActivityMap.get(ch.id) || ch.createdTimestamp;
      if (Date.now() - last > thresholdMs) {
        await ch.send({
          embeds: [baseEmbed().setDescription("⏰ سيتم إغلاق هذه التذكرة تلقائيًا بسبب عدم النشاط.")],
        }).catch(() => {});
        await closeTicket(ch, client.user);
      }
    }
  }, intervalMs);
}

// ---------- الأحداث ----------

client.once("clientReady", async () => {
  console.log(`✅ تم تسجيل الدخول كـ ${client.user.tag}`);
  console.log(`🎫 نظام تذاكر ${config.serverName} جاهز للعمل.`);
  client.user.setActivity(`تذاكر ${config.serverName}`, { type: 3 });

  const guild = client.guilds.cache.get(process.env.GUILD_ID);
  if (guild) await initActivityMap(guild);
  startAutoCloseChecker();
});

client.on("messageCreate", (message) => {
  if (!message.guild || message.author.bot) return;
  if (message.channel.parentId === config.ticketCategoryId) {
    lastActivityMap.set(message.channel.id, Date.now());
  }
});

client.on("interactionCreate", async (interaction) => {
  try {
    // ---------- الأوامر النصية (Slash Commands) ----------
    if (interaction.isChatInputCommand()) {
      const { commandName, member, channel, guild } = interaction;

      if (commandName === "setup-panel") {
        if (!isAdmin(member)) {
          return interaction.reply({ content: "❌ هذا الأمر للإدارة فقط.", ephemeral: true });
        }
        await channel.send({ embeds: [buildPanelEmbed(guild)], components: buildTypeButtonRows() });
        return interaction.reply({ content: "✅ تم نشر لوحة التذاكر بنجاح.", ephemeral: true });
      }

      if (commandName === "blacklist") {
        if (!isAdmin(member)) {
          return interaction.reply({ content: "❌ هذا الأمر للإدارة فقط.", ephemeral: true });
        }
        const sub = interaction.options.getSubcommand();

        if (sub === "add") {
          const target = interaction.options.getUser("member");
          const reason = interaction.options.getString("reason") || "غير محدد";
          addBlacklist(target.id, reason, member.id);
          await logAction(guild, baseEmbed().setTitle("⛔ إضافة للقائمة السوداء").addFields(
            { name: "العضو", value: `${target} (${target.id})`, inline: true },
            { name: "السبب", value: reason, inline: true },
            { name: "بواسطة", value: `${member}`, inline: true }
          ));
          return interaction.reply({ embeds: [baseEmbed().setDescription(`⛔ تم منع ${target} من فتح تذاكر.\n**السبب:** ${reason}`)], ephemeral: true });
        }

        if (sub === "remove") {
          const target = interaction.options.getUser("member");
          const existed = removeBlacklist(target.id);
          if (!existed) return interaction.reply({ content: "❌ هذا العضو غير موجود بالقائمة السوداء.", ephemeral: true });
          await logAction(guild, baseEmbed().setTitle("✅ إزالة من القائمة السوداء").addFields(
            { name: "العضو", value: `${target} (${target.id})`, inline: true },
            { name: "بواسطة", value: `${member}`, inline: true }
          ));
          return interaction.reply({ embeds: [baseEmbed().setDescription(`✅ تم رفع الحظر عن ${target}.`)], ephemeral: true });
        }

        if (sub === "list") {
          const list = listBlacklist();
          const entries = Object.entries(list);
          if (entries.length === 0) {
            return interaction.reply({ content: "📃 القائمة السوداء فارغة حاليًا.", ephemeral: true });
          }
          const desc = entries
            .map(([id, info]) => `• <@${id}> — **السبب:** ${info.reason}`)
            .join("\n")
            .slice(0, 4000);
          return interaction.reply({
            embeds: [baseEmbed().setTitle("⛔ القائمة السوداء").setDescription(desc)],
            ephemeral: true,
          });
        }
      }

      const topicInfo = parseTopic(channel.topic);
      const isTicketChannel = !!topicInfo.owner;

      if (["close", "claim", "unclaim", "add", "remove", "rename"].includes(commandName)) {
        if (!isTicketChannel) {
          return interaction.reply({ content: "❌ هذا الأمر يعمل فقط داخل روم تذكرة.", ephemeral: true });
        }
      }

      if (commandName === "close") {
        if (!isSupportOrAdmin(member)) {
          return interaction.reply({ content: "❌ إغلاق التذاكر مخصص لفريق الدعم أو الإدارة فقط.", ephemeral: true });
        }
        await interaction.reply({ content: "⏳ جاري إغلاق التذكرة..." });
        return closeTicket(channel, member.user);
      }

      if (commandName === "claim") {
        if (!isSupportOrAdmin(member)) {
          return interaction.reply({ content: "❌ هذا الأمر لفريق الدعم فقط.", ephemeral: true });
        }
        if (topicInfo.owner === member.id) {
          return interaction.reply({ content: "❌ لا يمكنك استلام تذكرتك الخاصة.", ephemeral: true });
        }
        if (topicInfo.claimed && topicInfo.claimed !== "none") {
          return interaction.reply({ content: `❌ هذه التذكرة مستلَمة بالفعل بواسطة <@${topicInfo.claimed}>.`, ephemeral: true });
        }
        await channel.setTopic(buildTopic({ ...topicInfo, claimed: member.id }));
        await interaction.reply({ embeds: [baseEmbed().setDescription(`🙋 تم استلام التذكرة بواسطة ${member}`)] });
        const msgs = await channel.messages.fetch({ limit: 5 });
        const controlMsg = msgs.find(m => m.author.id === client.user.id && m.components.length);
        if (controlMsg) controlMsg.edit({ components: [buildTicketControlRow(true)] }).catch(() => {});
        return;
      }

      if (commandName === "unclaim") {
        if (!isSupportOrAdmin(member)) {
          return interaction.reply({ content: "❌ هذا الأمر لفريق الدعم فقط.", ephemeral: true });
        }
        await channel.setTopic(buildTopic({ ...topicInfo, claimed: "none" }));
        await interaction.reply({ embeds: [baseEmbed().setDescription(`↩️ تم إلغاء استلام التذكرة بواسطة ${member}`)] });
        const msgs = await channel.messages.fetch({ limit: 5 });
        const controlMsg = msgs.find(m => m.author.id === client.user.id && m.components.length);
        if (controlMsg) controlMsg.edit({ components: [buildTicketControlRow(false)] }).catch(() => {});
        return;
      }

      if (commandName === "add") {
        if (!isSupportOrAdmin(member)) {
          return interaction.reply({ content: "❌ هذا الأمر لفريق الدعم فقط.", ephemeral: true });
        }
        const target = interaction.options.getUser("member");
        await channel.permissionOverwrites.edit(target.id, {
          ViewChannel: true,
          SendMessages: true,
          ReadMessageHistory: true,
        });
        return interaction.reply({ embeds: [baseEmbed().setDescription(`✅ تم إضافة ${target} إلى التذكرة.`)] });
      }

      if (commandName === "remove") {
        if (!isSupportOrAdmin(member)) {
          return interaction.reply({ content: "❌ هذا الأمر لفريق الدعم فقط.", ephemeral: true });
        }
        const target = interaction.options.getUser("member");
        await channel.permissionOverwrites.delete(target.id);
        return interaction.reply({ embeds: [baseEmbed().setDescription(`✅ تم إزالة ${target} من التذكرة.`)] });
      }

      if (commandName === "rename") {
        if (!isSupportOrAdmin(member)) {
          return interaction.reply({ content: "❌ هذا الأمر لفريق الدعم فقط.", ephemeral: true });
        }
        const newName = interaction.options.getString("name").slice(0, 90);
        await channel.setName(newName);
        return interaction.reply({ embeds: [baseEmbed().setDescription(`✅ تم تغيير اسم الروم إلى **${newName}**`)] });
      }

      if (commandName === "ticket-stats") {
        const data = loadData();
        const stats = ratingStats();
        const openCount = guild.channels.cache.filter(c => c.parentId === config.ticketCategoryId).size;
        return interaction.reply({
          embeds: [
            baseEmbed()
              .setTitle("📊 إحصائيات نظام التذاكر")
              .addFields(
                { name: "إجمالي التذاكر منذ التشغيل", value: `${data.ticketCounter || 0}`, inline: true },
                { name: "التذاكر المفتوحة حاليًا", value: `${openCount}`, inline: true },
                { name: "عدد الأعضاء بالقائمة السوداء", value: `${Object.keys(data.blacklist || {}).length}`, inline: true },
                { name: "متوسط التقييم", value: stats.count ? `${stats.average} ⭐ (${stats.count} تقييم)` : "لا يوجد بعد", inline: true }
              ),
          ],
          ephemeral: true,
        });
      }
    }

    // ---------- زر فتح تذكرة (لوحة منفصلة لكل نوع) ----------
    if (interaction.isButton() && interaction.customId.startsWith("open_ticket_type_")) {
      const typeId = interaction.customId.replace("open_ticket_type_", "");

      const blEntry = isBlacklisted(interaction.user.id);
      if (blEntry) {
        return interaction.reply({
          content: `⛔ لا يمكنك فتح تذاكر حاليًا.\n**السبب:** ${blEntry.reason}`,
          ephemeral: true,
        });
      }

      const existing = findExistingTicket(interaction.guild, interaction.user.id);
      if (existing && config.maxTicketsPerUser <= 1) {
        return interaction.reply({
          content: `❌ لديك بالفعل تذكرة مفتوحة: ${existing}`,
          ephemeral: true,
        });
      }

      return interaction.reply({
        content: "اختر أولوية التذكرة:",
        components: [buildPrioritySelectRow(typeId)],
        ephemeral: true,
      });
    }

    // ---------- اختيار الأولوية -> فتح المودال ----------
    if (interaction.isStringSelectMenu() && interaction.customId.startsWith("select_priority::")) {
      const typeId = interaction.customId.split("::")[1];
      const priorityId = interaction.values[0];
      return interaction.showModal(buildTicketModal(typeId, priorityId));
    }

    // ---------- إرسال المودال -> إنشاء الروم ----------
    if (interaction.isModalSubmit() && interaction.customId.startsWith("ticket_modal::")) {
      const [, typeId, priorityId] = interaction.customId.split("::");
      const subject = interaction.fields.getTextInputValue("subject");
      const description = interaction.fields.getTextInputValue("description");

      await interaction.deferReply({ ephemeral: true });

      const blEntry = isBlacklisted(interaction.user.id);
      if (blEntry) {
        return interaction.editReply({ content: `⛔ لا يمكنك فتح تذاكر حاليًا.\n**السبب:** ${blEntry.reason}` });
      }

      const existing = findExistingTicket(interaction.guild, interaction.user.id);
      if (existing && config.maxTicketsPerUser <= 1) {
        return interaction.editReply({ content: `❌ لديك بالفعل تذكرة مفتوحة: ${existing}` });
      }

      const channel = await createTicketChannel(interaction.guild, interaction.member, typeId, priorityId, subject, description);
      return interaction.editReply({ content: `✅ تم إنشاء تذكرتك: ${channel}` });
    }

    // ---------- زر الاستلام ----------
    if (interaction.isButton() && interaction.customId === "claim_ticket") {
      if (!isSupportOrAdmin(interaction.member)) {
        return interaction.reply({ content: "❌ هذا الزر لفريق الدعم فقط.", ephemeral: true });
      }
      const topicInfo = parseTopic(interaction.channel.topic);
      if (topicInfo.owner === interaction.user.id) {
        return interaction.reply({ content: "❌ لا يمكنك استلام تذكرتك الخاصة.", ephemeral: true });
      }
      if (topicInfo.claimed && topicInfo.claimed !== "none") {
        return interaction.reply({ content: `❌ هذه التذكرة مستلَمة بالفعل بواسطة <@${topicInfo.claimed}>.`, ephemeral: true });
      }
      await interaction.channel.setTopic(buildTopic({ ...topicInfo, claimed: interaction.user.id }));
      await interaction.update({ components: [buildTicketControlRow(true)] });
      return interaction.followUp({ embeds: [baseEmbed().setDescription(`🙋 تم استلام التذكرة بواسطة ${interaction.member}`)] });
    }

    // ---------- زر الإغلاق -> تأكيد ----------
    if (interaction.isButton() && interaction.customId === "close_ticket") {
      if (!isSupportOrAdmin(interaction.member)) {
        return interaction.reply({ content: "❌ إغلاق التذاكر مخصص لفريق الدعم أو الإدارة فقط.", ephemeral: true });
      }
      return interaction.reply({
        content: "⚠️ هل أنت متأكد من إغلاق هذه التذكرة؟",
        components: [buildConfirmCloseRow()],
        ephemeral: true,
      });
    }

    if (interaction.isButton() && interaction.customId === "cancel_close") {
      return interaction.update({ content: "✅ تم إلغاء عملية الإغلاق.", components: [] });
    }

    if (interaction.isButton() && interaction.customId === "confirm_close") {
      await interaction.update({ content: "⏳ جاري إغلاق التذكرة...", components: [] });
      return closeTicket(interaction.channel, interaction.user);
    }

    // ---------- أزرار التقييم (تأتي من الخاص) ----------
    if (interaction.isButton() && interaction.customId.startsWith("rate_")) {
      const [, stars, ticketNum, claimedBy] = interaction.customId.split("_");
      addRating({
        ticketNum,
        stars: Number(stars),
        ratedBy: interaction.user.id,
        claimedBy,
        at: new Date().toISOString(),
      });

      await interaction.update({
        content: `✅ شكرًا لتقييمك! (${"⭐".repeat(Number(stars))})`,
        embeds: [],
        components: [],
      });

      const guild = client.guilds.cache.get(process.env.GUILD_ID);
      if (guild) {
        await logAction(
          guild,
          baseEmbed()
            .setTitle("⭐ تقييم جديد")
            .addFields(
              { name: "التذكرة", value: `#${ticketNum}`, inline: true },
              { name: "التقييم", value: "⭐".repeat(Number(stars)), inline: true },
              { name: "بواسطة", value: `<@${interaction.user.id}>`, inline: true }
            )
        );
      }
      return;
    }
  } catch (err) {
    console.error("حدث خطأ أثناء معالجة التفاعل:", err);
    if (interaction.isRepliable()) {
      interaction
        .reply({ content: "⚠️ حدث خطأ غير متوقع، تم إبلاغ الإدارة.", ephemeral: true })
        .catch(() => {});
    }
  }
});

client.login(process.env.DISCORD_TOKEN);
