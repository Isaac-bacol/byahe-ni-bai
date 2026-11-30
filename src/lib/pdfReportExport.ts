import { jsPDF } from 'jspdf';
import type { UserProfile } from '../types';
import { formatLine, localDateTime, type Report, type ReportPeriod } from './report';

export interface ReportPdfData {
  periodLabel: string;
  period: ReportPeriod;
  user: UserProfile;
  report: Report;
}

const PESO = 'PHP '; // the built-in PDF fonts have no peso sign

async function loadLogoDataUrl(): Promise<string | null> {
  try {
    const res = await fetch('/logo.png?v=3');
    if (!res.ok) return null;
    const blob = await res.blob();
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(reader.result as string);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export async function exportReportToPdf(data: ReportPdfData): Promise<void> {
  const { report } = data;
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = 210;
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2; // 182mm

  // 1. Optional Logo
  const logoDataUrl = await loadLogoDataUrl();
  let textStartX = marginX;

  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, 'PNG', marginX, 12, 14, 14);
      textStartX = marginX + 17;
    } catch {
      textStartX = marginX;
    }
  }

  // 2. Official Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(2, 132, 199); // Sky 600
  doc.text('BYAHE NI BAI • BOHOL TRANSPORT TRACKER (v2.5.0)', textStartX, 16);

  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42); // Slate 900
  doc.text(data.periodLabel.toUpperCase(), textStartX, 22);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139); // Slate 500
  const roleName = data.user.user_type.replace('_', ' ').toUpperCase();
  doc.text(
    `Account: ${data.user.name} (${roleName}) • ${data.user.municipality}, Bohol`,
    textStartX,
    26.5
  );

  // Date Right Aligned
  doc.setFontSize(8);
  doc.setTextColor(148, 163, 184); // Slate 400
  const todayStr = new Date().toLocaleDateString('en-PH', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
  doc.text(`Generated: ${todayStr}`, pageWidth - marginX, 16, { align: 'right' });
  doc.text(report.range, pageWidth - marginX, 21, { align: 'right' });

  // Divider Line
  doc.setDrawColor(226, 232, 240); // Slate 200
  doc.setLineWidth(0.4);
  doc.line(marginX, 30, pageWidth - marginX, 30);

  // 3. 4 Key Metric Cards
  const cardY = 34;
  const cardHeight = 20;
  const cardGap = 3.5;
  const cardWidth = (contentWidth - cardGap * 3) / 4; // ~42.8mm

  const colors: [number, number, number][] = [
    [2, 132, 199], // Sky
    [13, 148, 136], // Teal
    [217, 119, 6], // Amber
    [5, 150, 105], // Emerald
  ];

  report.cards.forEach((card, idx) => {
    const x = marginX + idx * (cardWidth + cardGap);

    // Card background
    doc.setFillColor(248, 250, 252); // Slate 50
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, cardY, cardWidth, cardHeight, 2, 2, 'FD');

    // Label
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(...colors[idx]);
    doc.text(card.label.toUpperCase(), x + cardWidth / 2, cardY + 6, { align: 'center' });

    // Value
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(formatLine(card, PESO), x + cardWidth / 2, cardY + 14.5, { align: 'center' });
  });

  // 4. Detail panels
  let currentY = 58;
  for (const section of report.sections) {
    const height = 9 + section.lines.length * 5.5 + (section.note ? 4.5 : 0);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(marginX, currentY, contentWidth, height, 2.5, 2.5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(section.title.toUpperCase(), marginX + 4, currentY + 6);

    let lineY = currentY + 12;
    doc.setFontSize(8);
    for (const line of section.lines) {
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(71, 85, 105);
      doc.text(line.label, marginX + 4, lineY);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(formatLine(line, PESO), pageWidth - marginX - 4, lineY, { align: 'right' });
      lineY += 5.5;
    }

    if (section.note) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(100, 116, 139);
      doc.text(section.note, marginX + 4, lineY);
    }
    currentY += height + 3;
  }

  // 5. Trip log
  currentY += 4;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);
  doc.text('TRIP LOG & ROUTE DETAILS', marginX, currentY);

  currentY += 3;
  const drawTableHeader = () => {
    doc.setFillColor(241, 245, 249); // Slate 100
    doc.rect(marginX, currentY, contentWidth, 7, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(51, 65, 85);
    doc.text('DATE', marginX + 3, currentY + 4.8);
    doc.text('ROUTE (ORIGIN -> DESTINATION)', marginX + 28, currentY + 4.8);
    doc.text('DISTANCE', marginX + 115, currentY + 4.8, { align: 'right' });
    doc.text('TRIP FUEL', marginX + 145, currentY + 4.8, { align: 'right' });
    doc.text(
      data.user.user_type === 'motorist' ? 'PURPOSE' : 'FARE',
      pageWidth - marginX - 3,
      currentY + 4.8,
      { align: 'right' }
    );
    currentY += 7;
  };
  drawTableHeader();

  if (report.trips.length === 0) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);
    doc.text('No recorded trips found for this report period.', marginX + 3, currentY + 7);
    currentY += 14;
  } else {
    report.trips.forEach((t, index) => {
      if (currentY + 6.2 > 279) {
        doc.addPage();
        currentY = 14;
        drawTableHeader();
      }

      // Alternate row shading
      if (index % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(marginX, currentY, contentWidth, 6.2, 'F');
      }

      doc.setFont('helvetica', 'normal');
      doc.setTextColor(51, 65, 85);

      doc.text(localDateTime(t.date), marginX + 3, currentY + 4.4);

      const routeStr = `${t.origin || '-'} -> ${t.destination || '-'}`;
      const truncatedRoute = routeStr.length > 42 ? `${routeStr.slice(0, 39)}...` : routeStr;
      doc.text(truncatedRoute, marginX + 28, currentY + 4.4);

      doc.text(formatLine({ label: '', value: Number(t.distance_km) || 0, unit: 'km' }, PESO), marginX + 115, currentY + 4.4, {
        align: 'right',
      });

      doc.text(formatLine({ label: '', value: Number(t.fuel_cost) || 0, unit: 'peso' }, PESO), marginX + 145, currentY + 4.4, {
        align: 'right',
      });

      const lastCol =
        data.user.user_type === 'motorist'
          ? (t.purpose || '-')
          : formatLine({ label: '', value: Number(t.fare) || 0, unit: 'peso' }, PESO);
      doc.setFont('helvetica', 'bold');
      doc.text(lastCol, pageWidth - marginX - 3, currentY + 4.4, { align: 'right' });

      currentY += 6.2;
    });
  }

  // 6. Footer on every page
  const pageCount = doc.getNumberOfPages();
  for (let page = 1; page <= pageCount; page++) {
    doc.setPage(page);
    doc.setDrawColor(226, 232, 240);
    doc.line(marginX, 282, pageWidth - marginX, 282);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(148, 163, 184);
    doc.text(
      'Byahe ni Bai • Provincial Transport & Fuel Tracking System • Bohol, Philippines',
      marginX,
      287
    );
    doc.text(`Page ${page} of ${pageCount}`, pageWidth - marginX, 287, { align: 'right' });
  }

  // Save PDF
  const filename = `Byahe_ni_Bai_${data.period}_Report_${data.user.name.replace(/\s+/g, '_')}_${todayStr.replace(/\s+/g, '_')}.pdf`;
  doc.save(filename);
}
