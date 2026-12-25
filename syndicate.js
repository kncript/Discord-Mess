const mongoose = require('mongoose');
const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

const gangSchema = new mongoose.Schema({
    name: { type: String, required: true, unique: true },
    leaderId: { type: String, required: true },
    members: { type: [String], default: [] },
    vault: { type: Number, default: 0 },
    level: { type: Number, default: 1 },
    defense: { type: Number, default: 100 },
    lastRaid: { type: Number, default: 0 },
    createdAt: { type: Number, default: Date.now }
});

const turfSchema = new mongoose.Schema({
    key: { type: String, required: true, unique: true },
    label: { type: String, required: true },
    ownerGangId: { type: mongoose.Schema.Types.ObjectId, ref: 'Gang', default: null },
    incomePerHour: { type: Number, default: 250000 },
    lastClaim: { type: Number, default: Date.now }
});

const bountySchema = new mongoose.Schema({
    targetId: { type: String, required: true, unique: true },
    amount: { type: Number, required: true },
    placedBy: { type: String, required: true },
    createdAt: { type: Number, default: Date.now }
});

const Gang = mongoose.models.Gang || mongoose.model('Gang', gangSchema);
const Turf = mongoose.models.Turf || mongoose.model('Turf', turfSchema);
const Bounty = mongoose.models.Bounty || mongoose.model('Bounty', bountySchema);

const DEFAULT_TURFS = [
    { key: 'cho_den', label: 'Chợ Đen', incomePerHour: 300000 },
    { key: 'ngan_hang', label: 'Ngân Hàng Trung Ương', incomePerHour: 600000 },
    { key: 'cang_ca', label: 'Cảng Hải Sản', incomePerHour: 200000 }
];

let turfsReady = false;

async function ensureTurfs() {
    if (turfsReady || mongoose.connection.readyState !== 1) return;
    for (const t of DEFAULT_TURFS) {
        await Turf.updateOne(
            { key: t.key },
            { $setOnInsert: { ...t, ownerGangId: null, lastClaim: Date.now() } },
            { upsert: true }
        );
    }
    turfsReady = true;
}

function fmt(n) {
    return Number(n || 0).toLocaleString('vi-VN');
}

async function checkSeizureGuard(message, user, command, prefix, ownerId) {
    if (user.loan && !user.isSeized && Date.now() > user.loan.dueDate) {
        user.isSeized = true;
        await user.save();
    }

    const allowed = ['trano', 'repay', 'no', 'debt', 'menu', 'help'];
    if (user.isSeized && message.author.id !== ownerId && !allowed.includes(command)) {
        await message.reply(
            `🔒 **TÀI KHOẢN BỊ SIẾT NỢ!** Quá hạn **${fmt(user.loan?.totalDue)} VNĐ**.\n` +
            `Dùng \`${prefix}trano\` để trả nợ mở khóa (hoặc nhờ Admin \`${prefix}unno @bạn\`).`
        );
        return true;
    }
    return false;
}

async function handleSyndicateCommands({
    message, command, args, prefix, user, userId, ownerId, isAdmin, getUser
}) {
    await ensureTurfs();

    // --- VAY NỢ & SIẾT NỢ ---
    if (command === 'vay' || command === 'loan') {
        if (user.loan) return message.reply(`❌ Bạn còn nợ **${fmt(user.loan.totalDue)} VNĐ**. Dùng \`${prefix}trano\` trước.`);
        const amount = parseInt(args[0], 10);
        const MIN = 50000, MAX = 50000000;
        if (isNaN(amount) || amount < MIN || amount > MAX) {
            return message.reply(`Dùng: \`${prefix}vay <50.000 - 50.000.000>\` (Lãi 20%, hạn 24h).`);
        }
        const totalDue = Math.floor(amount * 1.2);
        user.coins += amount;
        user.loan = { amount, totalDue, dueDate: Date.now() + 24 * 60 * 60 * 1000 };
        user.isSeized = false;
        await user.save();
        return message.reply(`💵 Vay **${fmt(amount)} VNĐ** thành công. Tổng trả: **${fmt(totalDue)} VNĐ** trong 24h.`);
    }

    if (command === 'no' || command === 'debt') {
        if (!user.loan) return message.reply('✅ Bạn không có khoản nợ nào.');
        const left = user.loan.dueDate - Date.now();
        const status = left <= 0 || user.isSeized
            ? '🔴 QUÁ HẠN (BỊ SIẾT)'
            : `🟢 Còn ${Math.floor(left / 3600000)}h ${Math.floor((left % 3600000) / 60000)}m`;
        return message.reply(`📋 Nợ: **${fmt(user.loan.totalDue)} VNĐ** | ${status}`);
    }

    if (command === 'trano' || command === 'repay') {
        if (!user.loan) return message.reply('✅ Bạn sạch nợ.');
        if (user.coins < user.loan.totalDue) {
            return message.reply(`❌ Thiếu tiền trả nợ (cần **${fmt(user.loan.totalDue)} VNĐ**, ví có **${fmt(user.coins)} VNĐ**).`);
        }
        user.coins -= user.loan.totalDue;
        user.loan = null;
        user.isSeized = false;
        await user.save();
        return message.reply('✅ Trả nợ xong, đã gỡ siết nợ!');
    }

    if (command === 'unno' || command === 'xoano') {
        if (!await isAdmin(userId, message.member)) return message.reply('❌ Chỉ Admin.');
        const target = message.mentions.users.first();
        if (!target) return message.reply(`Dùng: \`${prefix}unno @user\``);
        const tUser = await getUser(target.id);
        tUser.loan = null;
        tUser.isSeized = false;
        await tUser.save();
        return message.reply(`🔓 Đã xóa nợ & mở khóa cho **${target.username}**.`);
    }

    // --- TRUY NÃ ---
    if (command === 'truyna') {
        const target = message.mentions.users.first();
        const reward = parseInt(args[1], 10);
        if (!target || target.bot || isNaN(reward) || reward < 100000) {
            return message.reply(`Dùng: \`${prefix}truyna @user <>= 100.000>\``);
        }
        if (user.coins < reward) return message.reply('❌ Không đủ tiền treo thưởng.');
        user.coins -= reward;
        await user.save();

        const existing = await Bounty.findOne({ targetId: target.id });
        const total = (existing?.amount || 0) + reward;
        await Bounty.findOneAndUpdate(
            { targetId: target.id },
            { targetId: target.id, amount: total, placedBy: userId, createdAt: Date.now() },
            { upsert: true }
        );
        return message.reply(`🚨 Truy nã <@${target.id}> — Tổng treo: **${fmt(total)} VNĐ**! Cướp thành công (\`${prefix}rob\`) sẽ húp trọn.`);
    }

    if (command === 'bounties') {
        const list = await Bounty.find().sort({ amount: -1 }).limit(10);
        if (!list.length) return message.reply('📭 Chưa có ai bị truy nã.');
        return message.reply(
            '🎯 **BẢNG TRUY NÃ**\n' +
            list.map((b, i) => `${i + 1}. <@${b.targetId}> — **${fmt(b.amount)} VNĐ**`).join('\n')
        );
    }

    // --- BĂNG ĐẢNG (SYNDICATE) ---
    if (command === 'gang' || command === 'bang') {
        const sub = (args[0] || '').toLowerCase();

        if (sub === 'create') {
            const name = args.slice(1).join(' ').trim();
            const COST = 5000000;
            if (!name || name.length > 24) return message.reply(`Dùng: \`${prefix}gang create <tên <= 24 ký tự>\` (Phí 5.000.000 VNĐ).`);
            const exists = await Gang.findOne({ members: userId });
            if (exists) return message.reply(`❌ Bạn đã ở trong băng **${exists.name}**.`);
            if (user.coins < COST) return message.reply(`❌ Cần **${fmt(COST)} VNĐ** để lập băng.`);

            user.coins -= COST;
            await user.save();
            const gang = await Gang.create({ name, leaderId: userId, members: [userId], vault: 1000000 });
            return message.reply(`🏴 Thành lập băng **${gang.name}** thành công! Quỹ khởi đầu: **${fmt(gang.vault)} VNĐ**.`);
        }

        if (sub === 'invite') {
            const target = message.mentions.users.first();
            const gang = await Gang.findOne({ leaderId: userId });
            if (!gang) return message.reply('❌ Chỉ thủ lĩnh mới mời được.');
            if (!target || target.bot) return message.reply(`Dùng: \`${prefix}gang invite @user\``);
            if (await Gang.findOne({ members: target.id })) return message.reply('❌ Người này đã có băng.');

            const row = new ActionRowBuilder().addComponents(
                new ButtonBuilder().setCustomId('gang_yes').setLabel('Gia nhập').setStyle(ButtonStyle.Success),
                new ButtonBuilder().setCustomId('gang_no').setLabel('Từ chối').setStyle(ButtonStyle.Danger)
            );
            const msg = await message.reply({ content: `🏴 <@${target.id}> được mời vào băng **${gang.name}** (30s).`, components: [row] });
            const col = msg.createMessageComponentCollector({ filter: i => i.user.id === target.id, time: 30000, max: 1 });
            col.on('collect', async i => {
                if (i.customId === 'gang_yes') {
                    const fresh = await Gang.findById(gang._id);
                    if (fresh && !fresh.members.includes(target.id)) {
                        fresh.members.push(target.id);
                        await fresh.save();
                    }
                    await i.update({ content: `✅ <@${target.id}> đã gia nhập **${gang.name}**!`, components: [] });
                } else {
                    await i.update({ content: `❌ <@${target.id}> từ chối lời mời.`, components: [] });
                }
            });
            return;
        }

        if (sub === 'deposit' || sub === 'dep') {
            const gang = await Gang.findOne({ members: userId });
            if (!gang) return message.reply('❌ Bạn chưa có băng.');
            const amt = args[1]?.toLowerCase() === 'all' ? user.coins : parseInt(args[1], 10);
            if (isNaN(amt) || amt <= 0 || user.coins < amt) return message.reply('❌ Số tiền không hợp lệ.');
            user.coins -= amt;
            gang.vault += amt;
            await user.save();
            await gang.save();
            return message.reply(`🏦 Đã nạp **${fmt(amt)} VNĐ** vào quỹ băng **${gang.name}**.`);
        }

        if (sub === 'upgrade') {
            const gang = await Gang.findOne({ leaderId: userId });
            if (!gang) return message.reply('❌ Chỉ thủ lĩnh mới nâng cấp được.');
            const cost = gang.level * 10000000;
            if (gang.vault < cost) return message.reply(`❌ Quỹ băng cần **${fmt(cost)} VNĐ** để lên Lv.${gang.level + 1}.`);
            gang.vault -= cost;
            gang.level += 1;
            gang.defense += 75;
            await gang.save();
            return message.reply(`🛡️ **${gang.name}** lên **Lv.${gang.level}** (Defense: ${gang.defense})!`);
        }

        if (sub === 'leave') {
            const gang = await Gang.findOne({ members: userId });
            if (!gang) return message.reply('❌ Bạn chưa có băng.');
            if (gang.leaderId === userId) return message.reply('❌ Thủ lĩnh không thể rời trực tiếp.');
            gang.members = gang.members.filter(id => id !== userId);
            await gang.save();
            return message.reply(`👋 Bạn đã rời băng **${gang.name}**.`);
        }

        const gang = await Gang.findOne({ members: userId });
        if (!gang) return message.reply(`Dùng \`${prefix}gang create <tên>\` để lập băng.`);
        const turfs = await Turf.find({ ownerGangId: gang._id });
        const embed = new EmbedBuilder()
            .setColor(0x9B59B6)
            .setTitle(`🏴 Băng: ${gang.name} (Lv.${gang.level})`)
            .setDescription(
                `👑 Thủ lĩnh: <@${gang.leaderId}>\n` +
                `👥 Thành viên: **${gang.members.length}**\n` +
                `💰 Quỹ băng: **${fmt(gang.vault)} VNĐ**\n` +
                `🛡️ Phòng thủ: **${gang.defense}**\n` +
                `🗺️ Địa bàn: ${turfs.length ? turfs.map(t => t.label).join(', ') : 'Chưa có'}`
            );
        return message.reply({ embeds: [embed] });
    }

    // --- ĐỊA BÀN (TURF) ---
    if (command === 'turf') {
        const sub = (args[0] || '').toLowerCase();
        const turfs = await Turf.find().populate('ownerGangId');

        if (sub === 'claim') {
            const gang = await Gang.findOne({ members: userId });
            if (!gang) return message.reply('❌ Bạn chưa có băng.');
            const owned = turfs.filter(t => t.ownerGangId && t.ownerGangId._id.equals(gang._id));
            if (!owned.length) return message.reply('❌ Băng bạn chưa giữ địa bàn nào.');

            let totalIncome = 0;
            const now = Date.now();
            for (const t of owned) {
                const hours = Math.floor((now - t.lastClaim) / 3600000);
                if (hours > 0) {
                    totalIncome += hours * t.incomePerHour;
                    t.lastClaim = now - ((now - t.lastClaim) % 3600000);
                    await t.save();
                }
            }
            if (totalIncome <= 0) return message.reply('⏳ Chưa đủ 1 giờ để thu địa tô.');
            gang.vault += totalIncome;
            await gang.save();
            return message.reply(`💸 Thu địa tô **+${fmt(totalIncome)} VNĐ** vào quỹ băng **${gang.name}**!`);
        }

        const lines = turfs.map(t =>
            `• **${t.label}** (\`${t.key}\`) — ${fmt(t.incomePerHour)}/h — Chủ: **${t.ownerGangId ? t.ownerGangId.name : 'Vô chủ'}**`
        );
        return message.reply(`🗺️ **BẢN ĐỒ ĐỊA BÀN**\n${lines.join('\n')}\nDùng \`${prefix}raid <tên băng | key địa bàn>\` để đánh chiếm.`);
    }

    // --- CHIẾN BANG / CƯỚP ĐỊA BÀN ---
    if (command === 'raid') {
        const atkGang = await Gang.findOne({ members: userId });
        if (!atkGang) return message.reply('❌ Bạn chưa có băng để raid.');
        const cd = 20 * 60 * 1000;
        if (Date.now() - atkGang.lastRaid < cd) {
            return message.reply(`⏳ Băng đang hồi sức, đợi **${Math.ceil((cd - (Date.now() - atkGang.lastRaid)) / 60000)} phút**.`);
        }

        const query = args.join(' ').trim().toLowerCase();
        if (!query) return message.reply(`Dùng: \`${prefix}raid <tên băng hoặc key địa bàn>\``);

        const targetTurf = await Turf.findOne({ key: query }).populate('ownerGangId');
        const defGang = targetTurf?.ownerGangId || await Gang.findOne({ name: new RegExp(`^${query}$`, 'i') });

        if (!defGang || defGang._id.equals(atkGang._id)) {
            return message.reply('❌ Không tìm thấy mục tiêu hợp lệ.');
        }

        atkGang.lastRaid = Date.now();
        const atkPower = atkGang.level * 120 + atkGang.members.length * 40 + Math.random() * 150;
        const defPower = defGang.defense + defGang.members.length * 30 + Math.random() * 120;

        if (atkPower >= defPower) {
            const loot = Math.floor(defGang.vault * 0.25);
            defGang.vault = Math.max(0, defGang.vault - loot);
            atkGang.vault += loot;
            defGang.defense = Math.max(50, defGang.defense - 25);
            if (targetTurf) {
                targetTurf.ownerGangId = atkGang._id;
                targetTurf.lastClaim = Date.now();
                await targetTurf.save();
            }
            await atkGang.save();
            await defGang.save();
            return message.reply(
                `🔥 **RAID THẮNG!** **${atkGang.name}** cướp **${fmt(loot)} VNĐ** từ **${defGang.name}**` +
                (targetTurf ? ` và chiếm luôn **${targetTurf.label}**!` : '!')
            );
        } else {
            const penalty = Math.min(atkGang.vault, Math.floor(atkGang.vault * 0.15));
            atkGang.vault -= penalty;
            defGang.vault += Math.floor(penalty * 0.5);
            await atkGang.save();
            await defGang.save();
            return message.reply(`💀 **RAID THẤT BẠI!** **${defGang.name}** bẻ gãy đợt tấn công, **${atkGang.name}** mất **${fmt(penalty)} VNĐ** quỹ.`);
        }
    }

    return false;
}

module.exports = {
    Gang,
    Turf,
    Bounty,
    checkSeizureGuard,
    handleSyndicateCommands
};
