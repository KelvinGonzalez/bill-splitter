/**
 * Generates a realistic high-resolution receipt image on an offscreen canvas
 * so users can immediately test highlighting, custom splits, and on-device OCR.
 */
export function generateSampleReceiptDataUrl(): string {
  const width = 760;
  const height = 1140;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  // Paper background with subtle warm off-white tone
  ctx.fillStyle = '#f8f6f0';
  ctx.fillRect(0, 0, width, height);

  // Subtle paper grain
  ctx.fillStyle = 'rgba(0, 0, 0, 0.015)';
  for (let i = 0; i < 600; i++) {
    const x = (i * 97) % width;
    const y = (i * 173) % height;
    ctx.fillRect(x, y, 2, 2);
  }

  ctx.fillStyle = '#1a1a1a';
  ctx.textBaseline = 'top';

  const centerText = (text: string, y: number, font: string) => {
    ctx.font = font;
    const metrics = ctx.measureText(text);
    ctx.fillText(text, (width - metrics.width) / 2, y);
  };

  const row = (left: string, right: string, y: number, bold = false, size = 28) => {
    ctx.font = `${bold ? '700' : '500'} ${size}px "Courier New", Courier, monospace`;
    ctx.fillText(left, 56, y);
    const rightWidth = ctx.measureText(right).width;
    ctx.fillText(right, width - 56 - rightWidth, y);
  };

  const dashedLine = (y: number) => {
    ctx.font = '500 24px "Courier New", Courier, monospace';
    ctx.fillStyle = '#555555';
    ctx.fillText('-'.repeat(44), 56, y);
    ctx.fillStyle = '#1a1a1a';
  };

  // Header
  centerText('LA ESQUINA BISTRO', 52, '700 38px "Courier New", Courier, monospace');
  centerText('412 CALLE SOL, SAN JUAN PR', 102, '500 22px "Courier New", Courier, monospace');
  centerText('TEL: (787) 555-0194', 134, '500 22px "Courier New", Courier, monospace');

  dashedLine(178);
  row('TABLE 14   GUESTS: 3', '12/21/2026', 210, false, 23);
  row('SERVER: MARIA', '08:15 PM', 244, false, 23);
  dashedLine(280);

  // Items
  let y = 324;
  const items: [string, string][] = [
    ['1  TRUFFLE FRIES (SHARED)', '11.50'],
    ['1  MOFONGO CAMARONES', '22.00'],
    ['1  MAHI MAHI TACOS', '18.50'],
    ['1  CHURRASCO BOWL', '24.00'],
    ['2  PASSIONFRUIT MOJITO', '24.00'],
    ['1  MEDALLA DRAFT', '5.50'],
    ['1  FLAN DE QUESO', '8.50'],
  ];

  for (const [name, price] of items) {
    row(name, price, y, false, 27);
    y += 58;
  }

  dashedLine(y + 10);
  y += 52;

  // Subtotal, Tax, Tip, Total
  row('SUBTOTAL', '114.00', y, true, 29);
  y += 54;
  row('IVU TAX (11.5%)', '13.11', y, false, 27);
  y += 50;
  row('SUGGESTED TIP (18%)', '20.52', y, false, 27);
  y += 50;

  dashedLine(y);
  y += 42;

  row('TOTAL', '147.63', y, true, 36);
  y += 76;

  centerText('THANK YOU FOR DINING WITH US!', y, '600 22px "Courier New", Courier, monospace');
  centerText('GRACIAS POR SU VISITA', y + 34, '500 20px "Courier New", Courier, monospace');

  return canvas.toDataURL('image/png');
}
