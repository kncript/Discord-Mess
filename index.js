const { Client, GatewayIntentBits, EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');
const express = require('express');
const mongoose = require('mongoose');
const axios = require('axios');
const { checkSeizureGuard, handleSyndicateCommands, Bounty } = require('./syndicate');

const UPDATE_CHANNEL_ID = "1540977738951819335";
const MARRIAGE_CHANNEL_ID = "1541003782492528740";
const ADMIN_LOG_CHANNEL_ID = "1541004363617533953";
const NSFW_CHANNEL_ID = "1541006208390139947";

// 1. Khởi tạo Express server (giữ bot online 24/7 trên Render)
const app = express();
const PORT = process.env.PORT || 10000;

app.get('/', (req, res) => {
    res.send('Bot đang hoạt động!');
});

app.listen(PORT, () => {
    console.log(`Web server đang chạy trên cổng ${PORT}`);
});

// 2. Kết nối MongoDB Atlas
const mongoURI = process.env.MONGO_URI;

if (mongoURI) {
    mongoose.connect(mongoURI)
        .then(() => console.log('✅ Đã kết nối thành công với MongoDB Atlas!'))
        .catch(err => console.error('❌ Lỗi kết nối MongoDB:', err));
} else {
    console.log('⚠️ Không tìm thấy biến MONGO_URI trong môi trường!');
}

const userSchema = new mongoose.Schema({
    userId: { type: String, required: true, unique: true },
    coins: { type: Number, default: 50000 },
    bank: { type: Number, default: 0 },
    lastBankInterest: { type: Number, default: () => Date.now() },
    lastDaily: { type: Number, default: 0 },
    lastFish: { type: Number, default: 0 },
    lastRob: { type: Number, default: 0 },
    streak: { type: Number, default: 0 },
    pet: { type: Object, default: null },
    marriage: { type: String, default: null },
    company: { type: Object, default: null },
    loan: { type: Object, default: null },
    isSeized: { type: Boolean, default: false }
});

const User = mongoose.model('User', userSchema);

const configSchema = new mongoose.Schema({
    key: { type: String, required: true, unique: true },
    admins: { type: Array, default: [] },
    botVersion: { type: Number, default: 1.000 }
});
const Config = mongoose.model('Config', configSchema);

async function getUser(userId) {
    let user = await User.findOne({ userId });
    if (!user) {
        user = new User({ userId, lastBankInterest: Date.now() });
        await user.save();
    } else {
        const now = Date.now();
        const oneHour = 60 * 60 * 1000;
        const baseTime = user.lastBankInterest || now;
        const hoursPassed = Math.floor((now - baseTime) / oneHour);

        if (hoursPassed > 0 && user.bank > 0) {
            let currentBank = user.bank;
            for (let i = 0; i < hoursPassed; i++) {
                currentBank += Math.floor(currentBank * 0.1);
            }
            user.bank = currentBank;
            user.lastBankInterest = now - ((now - baseTime) % oneHour);
            await user.save();
        }
    }
    return user;
}

async function getConfig() {
    let config = await Config.findOne({ key: 'global_config' });
    if (!config) {
        config = new Config({ key: 'global_config', admins: [], botVersion: 1.000 });
        await config.save();
    }
    return config;
}

// 3. Khởi tạo Discord Client
const client = new Client({
    intents: [
        GatewayIntentBits.Guilds,
        GatewayIntentBits.GuildMessages,
        GatewayIntentBits.MessageContent,
        GatewayIntentBits.GuildMembers
    ]
});

let isBotActive = true;
const OWNER_ID = "950579308051697725";
const PREFIX = '.';
const secretNumbers = new Map();

async function isAdmin(userId, member) {
    if (userId === OWNER_ID) return true;

    const config = await getConfig();
    if (config.admins.includes(userId)) return true;
    if (member && member.permissions.has('Administrator')) return true;

    return false;
}

client.once('ready', async () => {
    console.log(`Bot đã sẵn sàng! Đăng nhập với tên: ${client.user.tag}`);

    setInterval(async () => {
        const guild = client.guilds.cache.get("1216354495508910110");
        if (!guild) return;

        const channel = guild.channels.cache.get("1541013061169844335");
        if (!channel) return;

        const memberCount = guild.memberCount;
        await channel.setName(`🔊 Members: ${memberCount}`).catch(() => {});
    }, 5 * 60 * 1000);

    const config = await getConfig();
    config.botVersion = parseFloat((config.botVersion + 0.001).toFixed(3));
    await config.save();

    const versionString = `v${config.botVersion.toFixed(3)}`;

    if (UPDATE_CHANNEL_ID) {
        try {
            const channel = await client.channels.fetch(UPDATE_CHANNEL_ID);
            if (channel && channel.isTextBased()) {
                const updateEmbed = new EmbedBuilder()
                    .setColor(0x00FF00)
                    .setTitle(`🚀 BOT ĐÃ CẬP NHẬT PHIÊN BẢN ${versionString}!`)
                    .setDescription(`Hệ thống vừa được khởi động lại và cập nhật lên bản **${versionString}** thành công.\nGõ \`.menu\` để xem chi tiết!`)
                    .setTimestamp();

                await channel.send({ embeds: [updateEmbed] });
            }
        } catch (err) {
            console.error('Không thể gửi tin nhắn thông báo update:', err);
        }
    }
});

client.on('guildMemberAdd', async member => {
    if (!isBotActive) return;
    const channel = member.guild.systemChannel;
    if (!channel) return;

    const welcomeEmbed = new EmbedBuilder()
        .setColor(0x0099FF)
        .setTitle('✨ Chào mừng thành viên mới!')
        .setDescription(`Chào ${member.user.username} đã đến với server! Bạn nhận được **50.000 VNĐ** tiền khởi nghiệp!`)
        .setThumbnail(member.user.displayAvatarURL());

    const userData = await getUser(member.id);
    userData.coins += 50000;
    await userData.save();

    channel.send({ embeds: [welcomeEmbed] });
});

client.on('guildMemberRemove', member => {
    if (!isBotActive) return;
    const channel = member.guild.systemChannel;
    if (!channel) return;

    const byeEmbed = new EmbedBuilder()
        .setColor(0xFF0000)
        .setTitle('👋 Thành viên rời server')
        .setDescription(`Thành viên **${member.user.username}** đã rời khỏi server.`)
        .setThumbnail(member.user.displayAvatarURL())
        .setTimestamp();

    channel.send({ embeds: [byeEmbed] });
});

client.on('messageCreate', async message => {
    if (message.author.bot) return;
    const userId = message.author.id;

    if (message.content === PREFIX + 'bot off') {
        if (userId !== OWNER_ID) return message.reply('❌ Lệnh này chỉ dành riêng cho Chủ Bot Tối Cao!');
        isBotActive = false;
        await message.reply(`💤 Bot đã chuyển sang trạng thái **TẮT**.`);
        return;
    }

    if (message.content === PREFIX + 'bot on') {
        if (userId !== OWNER_ID) return message.reply('❌ Lệnh này chỉ dành riêng cho Chủ Bot Tối Cao!');
        isBotActive = true;
        await message.reply('🟢 Bot đã được **BẬT** trở lại!');
        return;
    }

    if (!isBotActive) return;
    if (!message.content.startsWith(PREFIX)) return;

    const args = message.content.slice(PREFIX.length).trim().split(/ +/);
    const command = args.shift().toLowerCase();

    if (command === 'nsfw') {
        if (userId !== OWNER_ID || message.channel.id !== NSFW_CHANNEL_ID) return;
        const nsfwList = [
            "https://example.com/link-nsfw-1.jpg",
            "https://example.com/link-nsfw-2.jpg",
            "Văn bản hoặc nội dung NSFW tùy chỉnh thứ 3"
        ];
        const randomContent = nsfwList[Math.floor(Math.random() * nsfwList.length)];
        return message.reply(randomContent);
    }

    const user = await getUser(userId);

    if (await checkSeizureGuard(message, user, command, PREFIX, OWNER_ID)) return;

    const handledSyndicate = await handleSyndicateCommands({
        message,
        command,
        args,
        prefix: PREFIX,
        user,
        userId,
        ownerId: OWNER_ID,
        isAdmin,
        getUser
    });
    if (handledSyndicate !== false) return;

    if (command === 'info') {
        const config = await getConfig();
        const infoEmbed = new EmbedBuilder()
            .setColor(0xF1C40F)
            .setTitle('🤖 THÔNG TIN HỆ THỐNG BOT')
            .setDescription(`Phiên bản hiện tại: **v${config.botVersion.toFixed(3)}**\nHệ thống kinh tế chuẩn VNĐ thực tế.\n👑 **Chủ Bot Tối Cao:** <@${OWNER_ID}>\n🌐 **Website Profile:** [Nhấn vào đây](https://hina-long-pfbot.netlify.app/)`)
            .setTimestamp();
        return message.reply({ embeds: [infoEmbed] });
    }

    if (command === 'hello') {
        return message.reply('Chào bạn! Bot đang hoạt động mượt mà với đầy đủ tính năng!');
    }

    // --- MENU BẤM NÚT CHUYỂN TRANG ---
    if (command === 'help' || command === 'menu') {
        const pages = [
            new EmbedBuilder()
                .setColor(0x00AE86)
                .setTitle('📖 MENU BOT - TRANG 1/4: KINH TẾ & THÔNG TIN')
                .addFields(
                    { name: 'ℹ️ Hệ Thống', value: `\`${PREFIX}info\` - Thông tin bot\n\`${PREFIX}hello\` - Kiểm tra trạng thái`, inline: false },
                    { name: '💰 Kinh Tế & Ngân Hàng', value: `\`${PREFIX}coins [@user]\` - Xem ví & ngân hàng\n\`${PREFIX}deposit <số / all>\` - Gửi ngân hàng (Lãi 10%/h)\n\`${PREFIX}withdraw <số / all>\` - Rút tiền\n\`${PREFIX}daily\` - Điểm danh chuỗi Streak\n\`${PREFIX}top\` - Bảng xếp hạng đại gia`, inline: false },
                    { name: '💍 Gia Đình & Công Ty', value: `\`${PREFIX}marry @user\` / \`${PREFIX}divorce\`\n\`${PREFIX}company open <số>\` / \`status\` / \`claim\``, inline: false }
                )
                .setFooter({ text: `Trang 1/4 • Tiền tố: ${PREFIX} • Bấm nút bên dưới để chuyển trang` }),

            new EmbedBuilder()
                .setColor(0x9B59B6)
                .setTitle('🏦 MENU BOT - TRANG 2/4: VAY NỢ, TRUY NÃ & BĂNG ĐẢNG')
                .addFields(
                    { name: '🏦 Vay Nợ & Siết Nợ', value: `\`${PREFIX}vay <số>\` - Vay nóng (lãi 20%, hạn 24h)\n\`${PREFIX}no\` - Xem khoản nợ & hạn trả\n\`${PREFIX}trano\` - Trả nợ mở khóa bot\n\`${PREFIX}unno @user\` - (Admin) Xóa nợ & gỡ siết`, inline: false },
                    { name: '🎯 Truy Nã', value: `\`${PREFIX}truyna @user <số>\` - Treo thưởng lên đầu mục tiêu\n\`${PREFIX}bounties\` - Xem bảng truy nã`, inline: false },
                    { name: '🏴 Băng Đảng & Địa Bàn', value: `\`${PREFIX}gang\` - Xem thông tin băng\n\`${PREFIX}gang create <tên>\` - Lập băng (5M VNĐ)\n\`${PREFIX}gang invite @user\` / \`leave\`\n\`${PREFIX}gang deposit <số / all>\` / \`upgrade\`\n\`${PREFIX}turf [claim]\` - Xem / thu địa tô\n\`${PREFIX}raid <tên băng | key địa bàn>\` - Đánh chiếm`, inline: false }
                )
                .setFooter({ text: `Trang 2/4 • Tiền tố: ${PREFIX} • Bấm nút bên dưới để chuyển trang` }),

            new EmbedBuilder()
                .setColor(0xE67E22)
                .setTitle('🎲 MENU BOT - TRANG 3/4: MINI-GAME & THÚ CƯNG')
                .addFields(
                    { name: '🎲 Mini-Game & Cờ Bạc', value: `\`${PREFIX}gai\` - Gacha ảnh waifu (5k)\n\`${PREFIX}cauca\` / \`${PREFIX}caucalist\` - Câu cá (50k)\n\`${PREFIX}xx <số / all> <tai/xiu>\` - Tài Xỉu\n\`${PREFIX}rob @user\` - Cướp tiền (+ ăn thưởng truy nã)\n\`${PREFIX}lode <00-99> <số tiền>\` - Xổ số lô đề\n\`${PREFIX}game\` / \`${PREFIX}doan <số>\` - Đoán số`, inline: false },
                    { name: '🐾 Hệ Thống Thú Cưng', value: `\`${PREFIX}pet buy <tên>\` - Nhận nuôi pet (100k)\n\`${PREFIX}pet\` - Xem thông tin pet\n\`${PREFIX}pet feed\` - Cho ăn tăng cấp\n\`${PREFIX}pet work\` - Sai pet kiếm tiền\n\`${PREFIX}pet sell\` - Bán pet`, inline: false }
                )
                .setFooter({ text: `Trang 3/4 • Tiền tố: ${PREFIX} • Bấm nút bên dưới để chuyển trang` }),

            new EmbedBuilder()
                .setColor(0xE74C3C)
                .setTitle('🛠 MENU BOT - TRANG 4/4: QUẢN TRỊ')
                .addFields(
                    { name: '🛠 Quản Trị (Admin)', value: `\`${PREFIX}vnd add <số> @user\` - Bơm tiền\n\`${PREFIX}vnd sub <số> @user\` - Trừ tiền\n\`${PREFIX}unno @user\` - Xóa nợ & mở khóa\n\`${PREFIX}clear <1-100>\` - Xóa tin nhắn\n\`${PREFIX}ban @user [lý do]\` / \`${PREFIX}unban <ID>\`\n\`${PREFIX}mute @user [lý do]\` / \`${PREFIX}unmute @user\``, inline: false },
                    { name: '👑 Chủ Bot Tối Cao', value: `\`${PREFIX}bot off\` / \`${PREFIX}bot on\`\n\`${PREFIX}vnd reset @user\`\n\`${PREFIX}admin add/remove @user\``, inline: false }
                )
                .setFooter({ text: `Trang 4/4 • Tiền tố: ${PREFIX} • Bấm nút bên dưới để chuyển trang` })
        ];

        const makeRow = (activeIdx, disabled = false) => new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('menu_0').setLabel('💰 Kinh Tế').setStyle(activeIdx === 0 ? ButtonStyle.Success : ButtonStyle.Secondary).setDisabled(disabled),
            new ButtonBuilder().setCustomId('menu_1').setLabel('🏴 Băng Đảng').setStyle(activeIdx === 1 ? ButtonStyle.Success : ButtonStyle.Secondary).setDisabled(disabled),
            new ButtonBuilder().setCustomId('menu_2').setLabel('🎲 Game & Pet').setStyle(activeIdx === 2 ? ButtonStyle.Success : ButtonStyle.Secondary).setDisabled(disabled),
            new ButtonBuilder().setCustomId('menu_3').setLabel('🛠 Admin').setStyle(activeIdx === 3 ? ButtonStyle.Success : ButtonStyle.Secondary).setDisabled(disabled)
        );

        let currentPage = 0;
        const menuMsg = await message.reply({ embeds: [pages[currentPage]], components: [makeRow(currentPage)] });

        const collector = menuMsg.createMessageComponentCollector({
            filter: i => i.user.id === userId && i.customId.startsWith('menu_'),
            time: 60000
        });

        collector.on('collect', async i => {
            currentPage = parseInt(i.customId.split('_')[1], 10);
            await i.update({ embeds: [pages[currentPage]], components: [makeRow(currentPage)] });
        });

        collector.on('end', () => {
            menuMsg.edit({ components: [makeRow(currentPage, true)] }).catch(() => {});
        });

        return;
    }

    if (command === 'coins' || command === 'balance') {
        const targetUser = message.mentions.users.first() || message.author;
        const targetData = await getUser(targetUser.id);
        return message.reply(
            `💰 Tài khoản của **${targetUser.username}**:\n` +
            `👛 Tiền mặt trong ví: **${Number(targetData.coins).toLocaleString('vi-VN')} VNĐ**\n` +
            `🏦 Tiết kiệm ngân hàng: **${Number(targetData.bank).toLocaleString('vi-VN')} VNĐ**`
        );
    }

    if (command === 'deposit' || command === 'dep') {
        const amount = args[0]?.toLowerCase() === 'all' ? user.coins : parseInt(args[0], 10);
        if (isNaN(amount) || amount <= 0) return message.reply(`Cách dùng: \`${PREFIX}deposit <số tiền / all>\``);
        if (user.coins < amount) return message.reply(`❌ Ví không đủ **${amount.toLocaleString('vi-VN')} VNĐ** để gửi!`);

        user.coins -= amount;
        user.bank += amount;
        await user.save();
        return message.reply(`🏦 Gửi thành công **${amount.toLocaleString('vi-VN')} VNĐ** vào ngân hàng!`);
    }

    if (command === 'withdraw' || command === 'with') {
        const amount = args[0]?.toLowerCase() === 'all' ? user.bank : parseInt(args[0], 10);
        if (isNaN(amount) || amount <= 0) return message.reply(`Cách dùng: \`${PREFIX}withdraw <số tiền / all>\``);
        if (user.bank < amount) return message.reply(`❌ Ngân hàng không có đủ số dư để rút!`);

        user.bank -= amount;
        user.coins += amount;
        await user.save();
        return message.reply(`🏧 Rút thành công **${amount.toLocaleString('vi-VN')} VNĐ** về ví!`);
    }

    if (command === 'daily') {
        const cooldownTime = 24 * 60 * 60 * 1000;
        const streakTimeout = 48 * 60 * 60 * 1000;
        const now = Date.now();
        const diff = now - user.lastDaily;

        if (diff < cooldownTime) {
            const timeLeft = cooldownTime - diff;
            const hours = Math.floor(timeLeft / (60 * 60 * 1000));
            const minutes = Math.floor((timeLeft % (60 * 60 * 1000)) / (60 * 1000));
            return message.reply(`⏳ Đã điểm danh rồi! Quay lại sau **${hours} giờ ${minutes} phút**.`);
        }

        user.streak = (user.lastDaily !== 0 && diff > streakTimeout) ? 1 : user.streak + 1;
        user.lastDaily = now;
        const totalReward = 20000 + Math.min((user.streak - 1) * 10000, 150000);

        user.coins += totalReward;
        await user.save();
        return message.reply(`🔥 Điểm danh thành công! Chuỗi Streak: **${user.streak} ngày**.\n🎁 Nhận lương **${totalReward.toLocaleString('vi-VN')} VNĐ**.`);
    }

    if (command === 'top') {
        const topUsers = await User.find().sort({ coins: -1 }).limit(10);
        let text = "🏆 **TOP 10 ĐẠI GIA SERVER (VNĐ):**\n";
        for (let i = 0; i < topUsers.length; i++) {
            const memberObj = await client.users.fetch(topUsers[i].userId).catch(() => ({ username: "Ẩn danh" }));
            const totalWealth = topUsers[i].coins + topUsers[i].bank;
            text += `**${i + 1}.** ${memberObj.username} - Tổng tài sản: **${Number(totalWealth).toLocaleString('vi-VN')} VNĐ**\n`;
        }
        return message.reply(text);
    }

    if (command === 'marry') {
        const target = message.mentions.users.first();
        if (!target) return message.reply(`Cách dùng: \`${PREFIX}marry @user\``);
        if (target.id === userId) return message.reply('❌ Không thể tự kết hôn với chính mình!');
        if (target.bot) return message.reply('❌ Không thể kết hôn với bot!');
        if (user.marriage) return message.reply('⚠️ Bạn đã có gia đình rồi!');

        const targetUser = await getUser(target.id);
        if (targetUser.marriage) return message.reply(`❌ **${target.username}** đã có gia đình rồi!`);

        const row = new ActionRowBuilder().addComponents(
            new ButtonBuilder().setCustomId('marry_accept').setLabel('Đồng ý ❤️').setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId('marry_decline').setLabel('Từ chối 💔').setStyle(ButtonStyle.Danger)
        );

        const proposalMsg = await message.reply({
            content: `💍 <@${target.id}>, bạn có nhận được lời cầu hôn từ **${message.author.username}**. Hãy nhấn nút bên dưới trong vòng 30 giây!`,
            components: [row]
        });

        const collector = proposalMsg.createMessageComponentCollector({ filter: i => i.user.id === target.id, time: 30000 });

        collector.on('collect', async i => {
            if (i.customId === 'marry_accept') {
                user.marriage = target.id;
                targetUser.marriage = userId;
                await user.save();
                await targetUser.save();

                await i.update({ content: `🎉 Chúc mừng cặp đôi **${message.author.username}** và **${target.username}** đã chính thức kết hôn! 💒`, components: [] });

                if (MARRIAGE_CHANNEL_ID) {
                    const mChannel = await client.channels.fetch(MARRIAGE_CHANNEL_ID).catch(() => null);
                    if (mChannel && mChannel.isTextBased()) {
                        await mChannel.send(`🔔 **THÔNG BÁO LỄ CƯỚI:** Chúc mừng <@${message.author.id}> và <@${target.id}> đã chính thức về chung một nhà! 💍✨`);
                    }
                }
            } else {
                await i.update({ content: `💔 Rất tiếc, **${target.username}** đã từ chối lời cầu hôn.`, components: [] });
            }
        });

        collector.on('end', async (_, reason) => {
            if (reason === 'time') {
                await proposalMsg.edit({ content: `⏰ Đã quá thời gian 30 giây, lời cầu hôn đã hết hiệu lực.`, components: [] }).catch(() => {});
            }
        });
        return;
    }

    if (command === 'divorce') {
        if (!user.marriage) return message.reply('❌ Bạn hiện tại đang độc thân mà!');
        const partnerData = await getUser(user.marriage);
        user.marriage = null;
        if (partnerData) {
            partnerData.marriage = null;
            await partnerData.save();
        }
        await user.save();
        return message.reply('📜 Bạn đã ly hôn thành công.');
    }

    if (command === 'company' || command === 'ct') {
        const subAction = args[0] ? args[0].toLowerCase() : '';

        if (subAction === 'open') {
            if (user.company) return message.reply(`⚠️ Bạn đang điều hành công ty rồi!`);
            const amount = parseInt(args[1], 10);
            const MIN_CAPITAL = 10000000000;
            if (isNaN(amount) || amount < MIN_CAPITAL || user.coins < amount) {
                return message.reply(`❌ Vốn tối thiểu **10.000.000.000 VNĐ** và đủ tiền trong ví.`);
            }
            user.coins -= amount;
            user.company = { invested: amount, startTime: Date.now() };
            await user.save();
            return message.reply(`🏢 Mở công ty thành công với **${amount.toLocaleString('vi-VN')} VNĐ**!`);
        }

        if (subAction === 'status') {
            if (!user.company) return message.reply('❌ Bạn chưa mở công ty nào.');
            const now = Date.now();
            const minutesPassed = Math.floor((now - user.company.startTime) / 60000);
            const hoursPassed = (now - user.company.startTime) / 3600000;
            const potentialProfit = Math.floor(user.company.invested * 2.0 * hoursPassed);
            return message.reply(
                `📊 Vốn: **${user.company.invested.toLocaleString('vi-VN')} VNĐ** | ${minutesPassed} phút\n` +
                `💵 Lãi dự kiến: **+${potentialProfit.toLocaleString('vi-VN')} VNĐ**`
            );
        }

        if (subAction === 'claim') {
            if (!user.company) return message.reply('❌ Bạn không có công ty nào.');
            const now = Date.now();
            const minutesPassed = Math.floor((now - user.company.startTime) / 60000);
            let isCooked = false;
            for (let i = 0; i < minutesPassed; i++) {
                if (Math.random() < 0.03) {
                    isCooked = true;
                    break;
                }
            }
            if (isCooked) {
                const lost = user.company.invested;
                user.company = null;
                await user.save();
                return message.reply(`💥 Công ty **COOK** sau ${minutesPassed} phút, mất **${lost.toLocaleString('vi-VN')} VNĐ**!`);
            }
            const hoursPassed = (now - user.company.startTime) / 3600000;
            const totalReturn = user.company.invested + Math.floor(user.company.invested * 2.0 * hoursPassed);
            user.coins += totalReturn;
            user.company = null;
            await user.save();
            return message.reply(`🎉 Chốt đơn thành công! Nhận **${totalReturn.toLocaleString('vi-VN')} VNĐ**.`);
        }
        return message.reply(`Dùng: \`${PREFIX}company open <số>\` | \`status\` | \`claim\``);
    }

    if (command === 'admin') {
        if (userId !== OWNER_ID) return message.reply('❌ Chỉ Chủ Bot mới có quyền này!');
        const action = args[0];
        const targetUser = message.mentions.users.first();
        if (!targetUser || (action !== 'add' && action !== 'remove')) return message.reply(`Dùng: \`${PREFIX}admin add/remove @user\``);

        const config = await getConfig();
        if (action === 'add') {
            if (config.admins.includes(targetUser.id)) return message.reply('Đã là admin!');
            config.admins.push(targetUser.id);
            await config.save();
            return message.reply(`✅ Đã cấp quyền Admin cho **${targetUser.username}**!`);
        }
        const index = config.admins.indexOf(targetUser.id);
        if (index === -1) return message.reply('Không có trong danh sách admin!');
        config.admins.splice(index, 1);
        await config.save();
        return message.reply(`✅ Đã gỡ quyền Admin của **${targetUser.username}**!`);
    }

    if (command === 'vnd' || command === 'xu') {
        const subAction = args[0];
        if (subAction === 'reset') {
            if (userId !== OWNER_ID) return message.reply('❌ Chỉ Chủ Bot!');
            const target = message.mentions.users.first();
            if (!target) return message.reply(`Dùng: \`${PREFIX}vnd reset @user\``);
            const targetUser = await getUser(target.id);
            targetUser.coins = 0;
            targetUser.bank = 0;
            await targetUser.save();
            return message.reply(`🔄 Đã reset tài sản của **${target.username}**!`);
        }
        if (!await isAdmin(userId, message.member)) return message.reply('❌ Không có quyền Admin!');

        const amount = parseInt(args[1], 10);
        const target = message.mentions.users.first() || message.author;
        const targetUser = await getUser(target.id);

        if (subAction === 'add') {
            if (isNaN(amount)) return message.reply(`Dùng: \`${PREFIX}vnd add <số tiền> @user\``);
            targetUser.coins += amount;
            await targetUser.save();
            return message.reply(`✅ Đã cộng **${amount.toLocaleString('vi-VN')} VNĐ** cho **${target.username}**.`);
        }
        if (subAction === 'sub') {
            if (isNaN(amount) || amount <= 0) return message.reply(`Dùng: \`${PREFIX}vnd sub <số tiền> @user\``);
            targetUser.coins = Math.max(0, targetUser.coins - amount);
            await targetUser.save();
            return message.reply(`✅ Đã trừ **${amount.toLocaleString('vi-VN')} VNĐ** của **${target.username}**.`);
        }
    }

    async function sendAdminLog(adminUser, actionName, targetName, reason) {
        if (!ADMIN_LOG_CHANNEL_ID) return;
        const logChannel = await client.channels.fetch(ADMIN_LOG_CHANNEL_ID).catch(() => null);
        if (logChannel && logChannel.isTextBased()) {
            const logEmbed = new EmbedBuilder()
                .setColor(0xE74C3C)
                .setTitle(`🛡️ ADMIN HÀNH ĐỘNG: ${actionName.toUpperCase()}`)
                .addFields(
                    { name: '👤 Người bị phạt', value: targetName, inline: true },
                    { name: '👮‍♂️ Admin thực hiện', value: `<@${adminUser.id}>`, inline: true },
                    { name: '📝 Lý do', value: reason, inline: false }
                )
                .setTimestamp();
            await logChannel.send({ embeds: [logEmbed] }).catch(() => {});
        }
    }

    if (command === 'ban') {
        if (!await isAdmin(userId, message.member)) return message.reply('❌ Không có quyền!');
        const targetMember = message.mentions.members.first();
        if (!targetMember) return message.reply(`Dùng: \`${PREFIX}ban @user [lý do]\``);
        const reason = args.slice(1).join(' ') || 'Không có lý do cụ thể';
        await targetMember.ban({ reason }).catch(() => null);
        await sendAdminLog(message.author, 'Ban Thành Viên', targetMember.user.tag, reason);
        return message.reply(`🔨 Đã ban **${targetMember.user.username}**.`);
    }

    if (command === 'unban') {
        if (!await isAdmin(userId, message.member)) return message.reply('❌ Không có quyền!');
        const targetId = args[0];
        await message.guild.members.unban(targetId).catch(() => null);
        await sendAdminLog(message.author, 'Unban Thành Viên', `ID: ${targetId}`, 'Gỡ lệnh cấm');
        return message.reply(`✅ Đã gỡ ban ID: **${targetId}**.`);
    }

    if (command === 'mute') {
        if (!await isAdmin(userId, message.member)) return message.reply('❌ Không có quyền!');
        const targetMember = message.mentions.members.first();
        if (!targetMember) return message.reply(`Dùng: \`${PREFIX}mute @user [lý do]\``);
        const reason = args.slice(1).join(' ') || 'Không có lý do cụ thể';
        await targetMember.timeout(24 * 60 * 60 * 1000, reason).catch(() => null);
        await sendAdminLog(message.author, 'Mute Thành Viên', targetMember.user.tag, reason);
        return message.reply(`🤐 Đã mute **${targetMember.user.username}** 24h.`);
    }

    if (command === 'unmute') {
        if (!await isAdmin(userId, message.member)) return message.reply('❌ Không có quyền!');
        const targetMember = message.mentions.members.first();
        if (!targetMember) return message.reply(`Dùng: \`${PREFIX}unmute @user\``);
        await targetMember.timeout(null, 'Unmute').catch(() => null);
        await sendAdminLog(message.author, 'Unmute Thành Viên', targetMember.user.tag, 'Gỡ mute');
        return message.reply(`✅ Đã gỡ mute **${targetMember.user.username}**.`);
    }

    if (command === 'caucalist' || command === 'listcau') {
        const listEmbed = new EmbedBuilder()
            .setColor(0x0099FF)
            .setTitle('📖 BẢNG GIÁ HẢI SẢN THỰC TẾ')
            .setDescription(`Phí câu: **50.000 VNĐ**.\n🗑️ Giày rách: 5k | 🐟 Cá chép: 50k | 🐠 Cá hồi: 200k | 🦈 Cá mập: 1M | 🐳 Cá voi: 5M`);
        return message.reply({ embeds: [listEmbed] });
    }

    if (command === 'cauca') {
        const cost = 50000;
        if (user.coins < cost) return message.reply(`🎣 Cần **${cost.toLocaleString('vi-VN')} VNĐ**!`);
        user.coins -= cost;

        const fishes = [
            { name: '🗑️ Chiếc giày rách', price: 5000, chance: 40 },
            { name: '🐟 Cá chép / Cá rô phi', price: 50000, chance: 30 },
            { name: '🐠 Cá hồi tươi', price: 200000, chance: 20 },
            { name: '🦈 Cá mập con', price: 1000000, chance: 8 },
            { name: '🐳 Cá voi thần thoại', price: 5000000, chance: 2 }
        ];
        const r = Math.random() * 100;
        let acc = 0, caught = fishes[0];
        for (const f of fishes) {
            acc += f.chance;
            if (r <= acc) { caught = f; break; }
        }
        user.coins += caught.price;
        await user.save();
        return message.reply(`🎣 Câu được **${caught.name}** (+**${caught.price.toLocaleString('vi-VN')} VNĐ**).`);
    }

    if (command === 'gai') {
        const cost = 5000;
        if (user.coins < cost) return message.reply(`Cần **${cost.toLocaleString('vi-VN')} VNĐ**.`);
        user.coins -= cost;
        await user.save();
        try {
            const loadingMsg = await message.reply('✨ Đang bốc thăm kho ảnh...');
            const res = await axios.get('https://api.github.com/repos/kncript/Discord-Mess/contents');
            const imgs = res.data.filter(f => f.type === 'file' && /\.(jpg|jpeg|png|webp|gif)$/i.test(f.name));
            if (!imgs.length) {
                user.coins += cost;
                await user.save();
                return loadingMsg.edit('❌ Không có ảnh.');
            }
            const pick = imgs[Math.floor(Math.random() * imgs.length)];
            const embed = new EmbedBuilder().setColor(0xFF00FF).setTitle(`✨ Waifu Gacha - ${message.author.username}`).setImage(pick.download_url);
            return loadingMsg.edit({ content: null, embeds: [embed] });
        } catch {
            user.coins += cost;
            await user.save();
            return message.reply('❌ Lỗi GitHub, đã hoàn tiền.');
        }
    }

    if (command === 'xx') {
        const bet = args[0]?.toLowerCase() === 'all' ? user.coins : parseInt(args[0], 10);
        const choice = (args[1] || '').toLowerCase();
        if (isNaN(bet) || bet <= 0 || user.coins < bet || (choice !== 'tai' && choice !== 'xiu')) {
            return message.reply(`Dùng: \`${PREFIX}xx <số / all> <tai/xiu>\``);
        }
        const d1 = Math.floor(Math.random() * 6) + 1;
        const d2 = Math.floor(Math.random() * 6) + 1;
        const d3 = Math.floor(Math.random() * 6) + 1;
        const total = d1 + d2 + d3;
        const result = total >= 11 ? 'tai' : 'xiu';
        if (choice === result) {
            user.coins += bet;
            await user.save();
            return message.reply(`🎲 [${d1}] [${d2}] [${d3}] (${total} - **${result.toUpperCase()}**) — Thắng **${(bet * 2).toLocaleString('vi-VN')} VNĐ**!`);
        }
        user.coins -= bet;
        await user.save();
        return message.reply(`🎲 [${d1}] [${d2}] [${d3}] (${total} - **${result.toUpperCase()}**) — Thua **${bet.toLocaleString('vi-VN')} VNĐ**.`);
    }

    if (command === 'rob' || command === 'cuop') {
        const targetMember = message.mentions.users.first();
        if (!targetMember || targetMember.id === userId) return message.reply(`Dùng: \`${PREFIX}rob @user\``);
        const cooldown = 30 * 60 * 1000;
        const now = Date.now();
        if (now - user.lastRob < cooldown) {
            return message.reply(`⏳ Đợi **${Math.ceil((cooldown - (now - user.lastRob)) / 60000)} phút**.`);
        }
        const targetUser = await getUser(targetMember.id);
        if (user.coins < 20000 || targetUser.coins < 20000) return message.reply('❌ Không đủ điều kiện cướp.');

        user.lastRob = now;
        if (Math.random() < 0.45) {
            let stolenAmount = Math.floor(Math.random() * (targetUser.coins * 0.3)) + 5000;
            const bounty = await Bounty.findOne({ targetId: targetMember.id });
            let bountyText = '';
            if (bounty) {
                stolenAmount += bounty.amount;
                bountyText = ` (+**${bounty.amount.toLocaleString('vi-VN')} VNĐ** truy nã)`;
                await Bounty.deleteOne({ targetId: targetMember.id });
            }
            targetUser.coins = Math.max(0, targetUser.coins - stolenAmount);
            user.coins += stolenAmount;
            await targetUser.save();
            await user.save();
            return message.reply(`🥷 Cướp thành công **${stolenAmount.toLocaleString('vi-VN')} VNĐ**${bountyText} từ **${targetMember.username}**!`);
        }
        user.coins = Math.max(0, user.coins - 15000);
        await user.save();
        return message.reply('🚨 Bị bắt phạt **15.000 VNĐ**.');
    }

    if (command === 'lode' || command === 'xoaso') {
        const choiceNum = args[0];
        const bet = parseInt(args[1], 10);
        if (!choiceNum || choiceNum.length !== 2 || isNaN(bet) || bet <= 0 || user.coins < bet) {
            return message.reply(`Dùng: \`${PREFIX}lode <00-99> <số tiền>\``);
        }
        user.coins -= bet;
        const winNum = String(Math.floor(Math.random() * 100)).padStart(2, '0');
        if (choiceNum === winNum) {
            const reward = bet * 70;
            user.coins += reward;
            await user.save();
            return message.reply(`🎰 **[${winNum}]** — Trúng **${reward.toLocaleString('vi-VN')} VNĐ**!`);
        }
        await user.save();
        return message.reply(`🎰 **[${winNum}]** — Xịt **${bet.toLocaleString('vi-VN')} VNĐ**.`);
    }

    if (command === 'pet') {
        const subAction = args[0];
        if (subAction === 'buy') {
            if (user.pet) return message.reply('⚠️ Bạn đã có pet rồi!');
            const petName = args.slice(1).join(' ');
            if (!petName || user.coins < 100000) return message.reply(`Dùng: \`${PREFIX}pet buy <tên>\` (100k VNĐ).`);
            user.coins -= 100000;
            user.pet = { name: petName, level: 1, exp: 0, lastFed: 0, lastWork: 0 };
            await user.save();
            return message.reply(`🎉 Nhận nuôi pet **${petName}**!`);
        }
        if (!user.pet) return message.reply(`🐾 Chưa có pet. Dùng \`${PREFIX}pet buy <tên>\`.`);
        const p = { ...user.pet };
        if (subAction === 'sell') {
            const sellPrice = Math.floor(Math.random() * 490000) + 10000;
            user.coins += sellPrice;
            user.pet = null;
            await user.save();
            return message.reply(`💸 Bán pet nhận **${sellPrice.toLocaleString('vi-VN')} VNĐ**.`);
        }
        if (subAction === 'feed') {
            if (Date.now() - p.lastFed < 4 * 3600000) return message.reply('🍖 Pet vẫn còn no!');
            p.lastFed = Date.now();
            p.exp += 20;
            if (p.exp >= p.level * 50) { p.level += 1; p.exp = 0; }
            user.pet = p;
            await user.save();
            return message.reply(`🍖 Đã cho pet ăn (Lv.${p.level}).`);
        }
        if (subAction === 'work') {
            if (Date.now() - p.lastWork < 3600000) return message.reply('⏳ Pet đang mệt!');
            p.lastWork = Date.now();
            const earned = p.level * 200000 + Math.floor(Math.random() * 150000) + 50000;
            user.coins += earned;
            user.pet = p;
            await user.save();
            return message.reply(`💼 Pet kiếm về **${earned.toLocaleString('vi-VN')} VNĐ**.`);
        }
        const embed = new EmbedBuilder().setColor(0x3498DB).setTitle(`🐾 ${p.name}`).setDescription(`Lv.${p.level} | EXP: ${p.exp}/${p.level * 50}`);
        return message.reply({ embeds: [embed] });
    }

    if (command === 'game') {
        secretNumbers.set(message.channel.id, Math.floor(Math.random() * 10) + 1);
        return message.reply(`🎮 Số bí mật 1-10 đã tạo. Gõ \`${PREFIX}doan <số>\`!`);
    }

    if (command === 'doan') {
        const current = secretNumbers.get(message.channel.id);
        const guess = parseInt(args[0], 10);
        if (!current || isNaN(guess)) return message.reply('Chưa có game hoặc số không hợp lệ.');
        if (guess === current) {
            user.coins += 15000;
            await user.save();
            secretNumbers.delete(message.channel.id);
            return message.reply('🏆 Chính xác! +15.000 VNĐ.');
        }
        return message.reply(guess < current ? '📈 Lớn hơn!' : '📉 Nhỏ hơn!');
    }

    if (command === 'clear') {
        if (!await isAdmin(userId, message.member)) return message.reply('Không có quyền!');
        const amount = parseInt(args[0], 10);
        if (isNaN(amount) || amount < 1 || amount > 100) return message.reply('Nhập 1-100.');
        await message.channel.bulkDelete(amount + 1, true).catch(() => {});
        const notify = await message.channel.send(`Đã xóa ${amount} tin nhắn!`);
        setTimeout(() => notify.delete().catch(() => {}), 3000);
    }
});

client.login(process.env.DISCORD_TOKEN);
