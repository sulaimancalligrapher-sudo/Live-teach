import {
  setCorsHeaders,
  parseBody,
  resolveServerTelegramConfig,
  sendDirectTelegramApi,
} from './_shared.ts';

export default async function handler(req: any, res: any) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  if (req.method === 'GET') {
    const webhookUrl = String(req.query?.webhookUrl || '').trim() || undefined;
    const cfg = await resolveServerTelegramConfig(webhookUrl);
    return res.status(200).json({
      success: Boolean(cfg.botToken),
      hasBotToken: Boolean(cfg.botToken),
      botUsername: cfg.botUsername || undefined,
      adminChatId: cfg.adminChatId || undefined,
      tokenSource: cfg.tokenSource,
      error: cfg.error,
    });
  }

  if (req.method === 'POST') {
    const body = parseBody(req);
    const webhookUrl = String(body.webhookUrl || '').trim() || undefined;
    const cfg = await resolveServerTelegramConfig(webhookUrl);

    if (!cfg.botToken) {
      return res.status(200).json({
        success: false,
        sentCount: 0,
        message: cfg.error || 'توكن بوت تيليغرام غير مضبوط في الإعدادات',
      });
    }

    if (body.action === 'test_admin') {
      const targetAdminChatId = String(body.adminChatId || cfg.adminChatId || '').trim();
      if (!targetAdminChatId) {
        return res.status(200).json({
          success: false,
          sentCount: 0,
          message: 'يرجى كتابة المعرف الإداري (Admin Chat ID) أولاً أو ضبطه في تيليغرام_الإعدادات',
        });
      }
      const botTag = body.botUsername || cfg.botUsername;
      const testMessage =
        String(body.message || '').trim() ||
        `✅ رسالة اختبار ناجحة من نظام الحصة المباشرة${botTag ? ` (@${String(botTag).replace(/^@/, '')})` : ''}`;

      const result = await sendDirectTelegramApi({
        botToken: cfg.botToken,
        chatId: targetAdminChatId,
        message: testMessage,
      });
      return res.status(200).json(result);
    }

    const chatId = String(body.chatId || '').trim();
    const message = String(body.message || '').trim();
    const photoUrl = String(body.photoUrl || '').trim() || undefined;

    const result = await sendDirectTelegramApi({
      botToken: cfg.botToken,
      chatId,
      message,
      photoUrl,
    });
    return res.status(200).json(result);
  }

  return res.status(405).json({ success: false, error: 'Method not allowed' });
}
