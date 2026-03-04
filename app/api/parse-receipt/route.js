const SYSTEM_PROMPT = `You are a receipt parser for a stock tracking tool used by small food businesses.
Extract every line item from this receipt as structured JSON.
Return ONLY a JSON object with this exact structure, no other text, no markdown fences:
{
  "supplier": "store name",
  "date": null,
  "currency": "GBP or USD or AUD etc based on what you see",
  "items": [
    {
      "name": "human-readable item name (expand abbreviations where obvious, e.g. CHKN -> Chicken)",
      "raw_name": "exact text as printed on receipt",
      "sku": "product code if visible, otherwise null",
      "quantity": 1,
      "unit_price": 0.00,
      "total_price": 0.00,
      "is_discount": false,
      "discount_for": "name of item this discount applies to, if applicable, otherwise null"
    }
  ],
  "total": 0.00
}
Rules:
- Expand obvious abbreviations (e.g. "CHKN" -> "Chicken", "VEG" -> "Vegetable", "KS" -> "Kirkland Signature")
- Mark discount/coupon/TPD lines with is_discount: true and link via discount_for
- Use positive numbers for purchases, negative total_price for discounts
- Include ALL items including non-food
- If quantity > 1, unit_price should be per-unit and total_price should be quantity * unit_price`;

export async function POST(request) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return Response.json(
      { error: "ANTHROPIC_API_KEY not configured" },
      { status: 500 }
    );
  }

  const { base64, mediaType } = await request.json();

  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": apiKey,
      "anthropic-version": "2023-06-01",
    },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 4000,
      system: SYSTEM_PROMPT,
      messages: [
        {
          role: "user",
          content: [
            {
              type: "image",
              source: { type: "base64", media_type: mediaType, data: base64 },
            },
            { type: "text", text: "Parse this receipt. Return only the JSON object." },
          ],
        },
      ],
    }),
  });

  if (!res.ok) {
    const err = await res.text();
    return Response.json(
      { error: `Anthropic API error: ${res.status}`, details: err },
      { status: res.status }
    );
  }

  const data = await res.json();
  const text = data.content?.[0]?.text || "";
  let clean = text.trim();
  if (clean.startsWith("```")) {
    clean = clean.split("\n").slice(1).join("\n");
    clean = clean.replace(/```\s*$/, "").trim();
  }

  try {
    const parsed = JSON.parse(clean);
    return Response.json(parsed);
  } catch (e) {
    return Response.json(
      { error: "Failed to parse AI response as JSON", raw: text },
      { status: 500 }
    );
  }
}
