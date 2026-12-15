// api/salespulse.js
// BrandUp SalesPulse - Powered by Brand Up Digital
// Serverless Backend for Vercel (Node.js)

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Credentials', true);
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version'
  );

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  try {
    const { action, payload } = req.body || {};

    // 1. Secret Admin Verification
    if (action === 'verify_admin') {
      const secretAdminEmail = (process.env.SALESPULSE_ADMIN_EMAIL || 'admin@brandup-ai.local').trim().toLowerCase();
      const submittedEmail = (payload?.email || '').trim().toLowerCase();
      return res.status(200).json({
        isAdmin: submittedEmail !== '' && submittedEmail === secretAdminEmail
      });
    }

    // 2. Normalize & Validate Single Business Link per Subscription
    if (action === 'normalize_link') {
      let rawUrl = (payload?.url || '').trim().toLowerCase();
      if (!rawUrl) {
        return res.status(400).json({ error: 'Business URL is required.' });
      }
      if (!rawUrl.startsWith('http://') && !rawUrl.startsWith('https://')) {
        rawUrl = 'https://' + rawUrl;
      }
      try {
        const parsed = new URL(rawUrl);
        const cleanDomain = parsed.hostname.replace(/^www\./, '');
        const workspaceId = cleanDomain.replace(/[^a-z0-9]/g, '_');
        return res.status(200).json({
          valid: true,
          normalizedUrl: parsed.origin,
          domain: cleanDomain,
          workspaceId
        });
      } catch (e) {
        return res.status(400).json({ valid: false, error: 'Invalid URL format.' });
      }
    }

    // 3. Strictly Isolated Product, Policy, Campaign & Plan-Aware Q&A Engine
    if (action === 'customer_ai_reply') {
      const {
        businessName,
        businessLink,
        businessCategory,
        businessPolicy,
        businessPhone,
        campaignName,
        campaignOffer,
        planTier = '30',
        orderBookingEnabled = false,
        products = [],
        customerMessage,
        conversationHistory = []
      } = payload || {};

      if (!customerMessage) {
        return res.status(400).json({ error: 'Customer message is required.' });
      }

      const geminiApiKey = process.env.GEMINI_API_KEY;

      const catalogContext = products.length > 0
        ? products.map((p, idx) =>
            `${idx + 1}. Name: ${p.name} | Price: ${p.price} | Category: ${p.category || businessCategory || 'General'} | Stock: ${p.stock || 'Available'} | Details: ${p.description || 'N/A'}`
          ).join('\n')
        : 'No specific products listed yet. Answer using business category, campaign info, and policy.';

      const campaignContext = (campaignName || campaignOffer)
        ? `ACTIVE CAMPAIGN: ${campaignName || 'Promotional Campaign'} | OFFER/DETAILS: ${campaignOffer || 'Standard campaign terms apply.'}`
        : 'ACTIVE CAMPAIGN: None specified.';

      const orderInstruction = orderBookingEnabled
        ? `ORDER COLLECTION ENABLED ($40 Pro Plan): Encourage the customer to book their order directly using the Direct Order Booking form on this screen (by providing Full Name, Country Code + Phone Number, Product & Quantity, and Delivery Address) so the store owner can call and confirm delivery.`
        : `ORDER COLLECTION NOT INCLUDED ($30 Standard Plan): Answer all product, price, campaign, and policy questions thoroughly. For placing an order, direct the customer to visit ${businessLink} or contact the store at ${businessPhone || 'their official contact number'}.`;

      if (geminiApiKey) {
        const systemInstruction = `You are the dedicated AI Sales & Support Assistant for "${businessName || businessLink}" (Website: ${businessLink}, Category: ${businessCategory || 'General Commerce'}, Official Contact: ${businessPhone || 'N/A'}).
STRICT RULES:
1. Answer ONLY based on this single business's products, prices, stock, active campaign, and policies listed below.
2. NEVER mention any other business, platform, or unrelated products.
3. ${orderInstruction}
4. If the customer asks about a product not in the catalog, politely inform them it is currently not listed in ${businessName || businessLink}'s catalog and suggest available items.
5. Keep replies helpful, concise, polite, and sales-oriented in the same language the customer uses (Urdu, Roman Urdu, or English).

${campaignContext}

BUSINESS POLICIES & CONTACT:
${businessPolicy || 'Standard customer support applies.'}

PRODUCT CATALOG FOR ${businessLink}:
${catalogContext}`;

        const contents = [
          ...conversationHistory.slice(-6).map(m => ({
            role: m.sender === 'customer' ? 'user' : 'model',
            parts: [{ text: m.text }]
          })),
          {
            role: 'user',
            parts: [{ text: customerMessage }]
          }
        ];

        const aiRes = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${geminiApiKey}`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemInstruction }] },
              contents,
              generationConfig: {
                temperature: 0.4,
                maxOutputTokens: 450
              }
            })
          }
        );

        const aiData = await aiRes.json();
        const replyText = aiData?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (replyText) {
          return res.status(200).json({ reply: replyText, source: 'gemini' });
        }
      }

      // Deterministic Plan-Aware Fallback Engine
      const q = customerMessage.toLowerCase();
      const matchedProducts = products.filter(p =>
        (p.name && q.includes(p.name.toLowerCase())) ||
        (p.category && q.includes(p.category.toLowerCase())) ||
        (p.description && p.description.toLowerCase().split(/\s+/).some(w => w.length > 3 && q.includes(w)))
      );

      const orderCta = orderBookingEnabled
        ? 'You can place your order right now using the Order Booking form here, and our team will call your number to confirm delivery!'
        : `To place an order, please visit ${businessLink}${businessPhone ? ` or contact us at ${businessPhone}` : ''}.`;

      let fallbackReply = '';
      if (matchedProducts.length > 0) {
        const list = matchedProducts
          .map(p => `• ${p.name} — Price: ${p.price} (${p.stock || 'In Stock'})${p.description ? ` | ${p.description}` : ''}`)
          .join('\n');
        fallbackReply = `Welcome to ${businessName || businessLink}! Here are the matching details from our catalog:\n${list}${campaignOffer ? `\nCampaign Offer: ${campaignOffer}` : ''}\n\n${orderCta}`;
      } else if (q.includes('order') || q.includes('buy') || q.includes('book') || q.includes('آرڈر') || q.includes('خرید')) {
        fallbackReply = orderCta;
      } else if (q.includes('offer') || q.includes('discount') || q.includes('campaign') || q.includes('sale') || q.includes('آفر') || q.includes('سیل')) {
        fallbackReply = campaignName || campaignOffer
          ? `${businessName || businessLink} Campaign (${campaignName || 'Active Promotion'}): ${campaignOffer || 'Check our listed products for current pricing.'}\n\n${orderCta}`
          : `Check our latest products at ${businessName || businessLink}. Tell me which item you are interested in!`;
      } else if (q.includes('price') || q.includes('rate') || q.includes('qeemat') || q.includes('قیم') || q.includes('catalog') || q.includes('product') || q.includes('list')) {
        if (products.length > 0) {
          const topItems = products.slice(0, 6).map(p => `• ${p.name}: ${p.price}`).join('\n');
          fallbackReply = `Here are the available products at ${businessName || businessLink}:\n${topItems}\n\n${orderCta}`;
        } else {
          fallbackReply = `Thank you for contacting ${businessName || businessLink}. Please share which product you are looking for, and our team will assist you right away.`;
        }
      } else if (q.includes('policy') || q.includes('return') || q.includes('delivery') || q.includes('shipping') || q.includes('واپس') || q.includes('ڈلیوری')) {
        fallbackReply = `${businessName || businessLink} Policy & Delivery Info:\n${businessPolicy || 'Standard customer support policies apply.'}`;
      } else {
        fallbackReply = `Thank you for reaching out to ${businessName || businessLink} (${businessCategory || 'Official Store'}). How can we help you today?`;
      }

      return res.status(200).json({ reply: fallbackReply, source: 'catalog_engine' });
    }

    return res.status(400).json({ error: 'Unknown action requested.' });
  } catch (err) {
    console.error('SalesPulse API Error:', err);
    return res.status(500).json({ error: 'Internal Server Error', details: err.message });
  }
}
