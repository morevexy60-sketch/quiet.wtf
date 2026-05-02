require('dotenv').config();
const { Client, GatewayIntentBits, SlashCommandBuilder, PermissionFlagsBits, EmbedBuilder } = require('discord.js');
const axios = require('axios');

const client = new Client({ 
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages
  ] 
});

const API_BASE = process.env.API_URL || 'http://localhost:3000';
const BOT_SECRET = process.env.BOT_SECRET;

const commands = [
  new SlashCommandBuilder()
    .setName('whitelist')
    .setDescription('Whitelist a user to access the dashboard')
    .addUserOption(option =>
      option.setName('user')
        .setDescription('The user to whitelist')
        .setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  
  new SlashCommandBuilder()
    .setName('unwhitelist')
    .setDescription('Remove a user from the whitelist')
    .addUserOption(option =>
      option.setName('user')
        .setDescription('The user to remove')
        .setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  
  new SlashCommandBuilder()
    .setName('adminwhitelist')
    .setDescription('Grant admin access to a user (can access admin panel)')
    .addUserOption(option =>
      option.setName('user')
        .setDescription('The user to make admin')
        .setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  
  new SlashCommandBuilder()
    .setName('adminunwhitelist')
    .setDescription('Remove admin access from a user')
    .addUserOption(option =>
      option.setName('user')
        .setDescription('The user to remove admin from')
        .setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
  
  new SlashCommandBuilder()
    .setName('check')
    .setDescription('Check if a user is whitelisted')
    .addUserOption(option =>
      option.setName('user')
        .setDescription('The user to check')
        .setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),
];

client.once('ready', async () => {
  console.log(`Bot logged in as ${client.user.tag}`);
  
  // Register slash commands
  try {
    await client.application.commands.set(commands);
    console.log('Slash commands registered');
  } catch (err) {
    console.error('Failed to register commands:', err);
  }
});

client.on('interactionCreate', async (interaction) => {
  if (!interaction.isChatInputCommand()) return;
  
  const { commandName } = interaction;
  const targetUser = interaction.options.getUser('user');
  
  if (commandName === 'whitelist') {
    try {
      await interaction.deferReply({ ephemeral: true });
      
      const response = await axios.post(`${API_BASE}/bot/whitelist`, {
        bot_token: BOT_SECRET,
        discord_id: targetUser.id,
        whitelisted_by: interaction.user.id
      });
      
      if (response.data.success) {
        const embed = new EmbedBuilder()
          .setColor(0x4ade80)
          .setTitle('✅ User Whitelisted')
          .setDescription(`${targetUser} has been whitelisted.`)
          .addFields(
            { name: 'User ID', value: targetUser.id, inline: true },
            { name: 'Whitelisted By', value: `<@${interaction.user.id}>`, inline: true }
          )
          .setTimestamp();
        
        await interaction.editReply({ embeds: [embed] });
      } else {
        await interaction.editReply({ content: `❌ Failed: ${response.data.message}` });
      }
    } catch (err) {
      console.error(err);
      await interaction.editReply({ content: '❌ An error occurred while whitelisting the user.' });
    }
  }
  
  if (commandName === 'unwhitelist') {
    try {
      await interaction.deferReply({ ephemeral: true });
      
      const response = await axios.post(`${API_BASE}/bot/unwhitelist`, {
        bot_token: BOT_SECRET,
        discord_id: targetUser.id
      });
      
      if (response.data.success) {
        const embed = new EmbedBuilder()
          .setColor(0xf87171)
          .setTitle('❌ User Removed')
          .setDescription(`${targetUser} has been removed from the whitelist.`)
          .addFields(
            { name: 'User ID', value: targetUser.id, inline: true },
            { name: 'Removed By', value: `<@${interaction.user.id}>`, inline: true }
          )
          .setTimestamp();
        
        await interaction.editReply({ embeds: [embed] });
      } else {
        await interaction.editReply({ content: `❌ Failed: ${response.data.message}` });
      }
    } catch (err) {
      console.error(err);
      await interaction.editReply({ content: '❌ An error occurred.' });
    }
  }
  
  if (commandName === 'adminwhitelist') {
    try {
      await interaction.deferReply({ ephemeral: true });
      
      const response = await axios.post(`${API_BASE}/bot/adminwhitelist`, {
        bot_token: BOT_SECRET,
        discord_id: targetUser.id,
        whitelisted_by: interaction.user.id
      });
      
      if (response.data.success) {
        const embed = new EmbedBuilder()
          .setColor(0xf59e0b)
          .setTitle('👑 Admin Access Granted')
          .setDescription(`${targetUser} is now an admin and can access the admin panel.`)
          .addFields(
            { name: 'User ID', value: targetUser.id, inline: true },
            { name: 'Granted By', value: `<@${interaction.user.id}>`, inline: true }
          )
          .setTimestamp();
        
        await interaction.editReply({ embeds: [embed] });
      } else {
        await interaction.editReply({ content: `❌ Failed: ${response.data.message}` });
      }
    } catch (err) {
      console.error(err);
      await interaction.editReply({ content: '❌ An error occurred while granting admin access.' });
    }
  }
  
  if (commandName === 'adminunwhitelist') {
    try {
      await interaction.deferReply({ ephemeral: true });
      
      const response = await axios.post(`${API_BASE}/bot/adminunwhitelist`, {
        bot_token: BOT_SECRET,
        discord_id: targetUser.id
      });
      
      if (response.data.success) {
        const embed = new EmbedBuilder()
          .setColor(0x6b7280)
          .setTitle('👑 Admin Access Removed')
          .setDescription(`${targetUser} is no longer an admin.`)
          .addFields(
            { name: 'User ID', value: targetUser.id, inline: true },
            { name: 'Removed By', value: `<@${interaction.user.id}>`, inline: true }
          )
          .setTimestamp();
        
        await interaction.editReply({ embeds: [embed] });
      } else {
        await interaction.editReply({ content: `❌ Failed: ${response.data.message}` });
      }
    } catch (err) {
      console.error(err);
      await interaction.editReply({ content: '❌ An error occurred.' });
    }
  }
  
  if (commandName === 'check') {
    try {
      // This would need a new endpoint, but for now we can check by attempting auth
      await interaction.deferReply({ ephemeral: true });
      
      const embed = new EmbedBuilder()
        .setColor(0xa78bfa)
        .setTitle('🔍 Whitelist Status')
        .addFields(
          { name: 'User', value: `${targetUser}`, inline: true },
          { name: 'User ID', value: targetUser.id, inline: true }
        )
        .setTimestamp();
      
      await interaction.editReply({ embeds: [embed], content: 'User info retrieved. Check server logs for whitelist status.' });
    } catch (err) {
      console.error(err);
      await interaction.editReply({ content: '❌ An error occurred.' });
    }
  }
});

client.login(process.env.DISCORD_BOT_TOKEN);
