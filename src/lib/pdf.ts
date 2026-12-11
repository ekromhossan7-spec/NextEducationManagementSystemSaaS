import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type {
  EmployeeServiceBookPayload,
  ResultRecord,
  StudentAcademicHistoryResponse,
  TabulationResponse,
} from '../types/index';

export interface PdfReportColumn {
  key: string;
  label: string;
  align?: 'left' | 'right' | 'center';
  mono?: boolean;
}

export interface PdfReportSummaryItem {
  label: string;
  value: string;
}

export interface TableReportPdfOptions {
  filename?: string;
  title: string;
  subtitle?: string;
  institutionName: string;
  institutionCode?: string;
  institutionLogoUrl?: string;
  institutionAddress?: string;
  institutionPhone?: string;
  dateRangeLabel?: string;
  dateRangePrefix?: string;
  totalRecordsLabel?: string;
  totalCount?: number;
  generatedBy?: string;
  summaryItems?: PdfReportSummaryItem[];
  columns: PdfReportColumn[];
  rows: Array<Record<string, string | number | null | undefined>>;
  footerNote?: string;
}

export interface InvoicePdfData {
  organization: {
    name: string;
    email: string;
    phone?: string;
    address?: string;
    logo_url?: string;
    currency?: string;
  };
  invoice: {
    invoice_number: string;
    internal_txn_id: string;
    gateway_txn_id?: string;
    payment_method: string;
    total_amount: number;
    status: string;
    notes?: string;
    created_at: string;
    student_name: string;
    student_code?: string;
    roll_number?: string;
    class_name?: string;
    section_name?: string;
    collected_by_name?: string;
    bank_name?: string;
    bank_account_number?: string;
  };
  items: Array<{
    purpose_name: string;
    purpose_code: string;
    billing_period: string;
    paid_item_amount: number;
  }>;
}

function sanitizePdfText(value: unknown): string {
  if (value === null || value === undefined) return '—';
  const raw = String(value)
    .replace(/\u09F3/g, 'BDT ')
    .replace(/\u2192/g, '->')
    .replace(/\u2022/g, '-')
    .replace(/[\r\n]+/g, ' ')
    .trim();
  return raw || '—';
}

function buildSafeFilename(rawName: string, fallback = 'report'): string {
  const base = rawName
    .toLowerCase()
    .replace(/\.pdf$/i, '')
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return `${base || fallback}.pdf`;
}

function triggerPdfDownload(doc: jsPDF, filename: string): void {
  const safeName = buildSafeFilename(filename);
  const blob = doc.output('blob');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = safeName;
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1500);
}

async function loadImageAsPngDataUrl(src?: string): Promise<string | null> {
  if (!src || !src.trim()) return null;
  const trimmed = src.trim();
  if (trimmed.startsWith('data:image/png;base64,') || trimmed.startsWith('data:image/jpeg;base64,')) {
    return trimmed;
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = window.setTimeout(() => resolve(null), 2000);

    img.onload = () => {
      window.clearTimeout(timer);
      try {
        const canvas = document.createElement('canvas');
        const size = 96;
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, size, size);
        const scale = Math.min(size / img.naturalWidth, size / img.naturalHeight);
        const drawW = img.naturalWidth * scale;
        const drawH = img.naturalHeight * scale;
        ctx.drawImage(img, (size - drawW) / 2, (size - drawH) / 2, drawW, drawH);
        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve(null);
      }
    };

    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };

    img.src = trimmed;
  });
}

function drawMonogramBadge(doc: jsPDF, x: number, y: number, size: number, label: string): void {
  const initials = (label || 'ED')
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0] || '')
    .join('')
    .toUpperCase() || 'ED';
  doc.setFillColor(15, 23, 42);
  doc.roundedRect(x, y, size, size, 1.5, 1.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(255, 255, 255);
  doc.text(initials, x + size / 2, y + size / 2 + 1.3, { align: 'center' });
}

export async function downloadTableReportPdf(options: TableReportPdfOptions): Promise<void> {
  const orientation = options.columns.length >= 6 ? 'landscape' : 'portrait';
  const doc = new jsPDF({ orientation, unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 12;
  const contentWidth = pageWidth - marginX * 2;
  let cursorY = 12;

  const logoDataUrl = await loadImageAsPngDataUrl(options.institutionLogoUrl);
  const logoSize = 12;

  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, 'PNG', marginX, cursorY, logoSize, logoSize);
    } catch {
      drawMonogramBadge(doc, marginX, cursorY, logoSize, options.institutionName);
    }
  } else {
    drawMonogramBadge(doc, marginX, cursorY, logoSize, options.institutionName);
  }

  const instTitle = sanitizePdfText(
    options.institutionCode
      ? `${options.institutionName} (${options.institutionCode})`
      : options.institutionName
  );
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text(instTitle, marginX + logoSize + 4, cursorY + 4.5, {
    maxWidth: contentWidth * 0.56,
  });

  const contactLine = [options.institutionAddress, options.institutionPhone]
    .filter((v) => v && v.trim())
    .join(' · ');
  if (contactLine) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(sanitizePdfText(contactLine), marginX + logoSize + 4, cursorY + 9.5, {
      maxWidth: contentWidth * 0.56,
    });
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(sanitizePdfText(options.title).toUpperCase(), pageWidth - marginX, cursorY + 4.5, {
    align: 'right',
    maxWidth: contentWidth * 0.38,
  });

  if (options.subtitle) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(sanitizePdfText(options.subtitle), pageWidth - marginX, cursorY + 9.5, {
      align: 'right',
      maxWidth: contentWidth * 0.38,
    });
  }

  cursorY += logoSize + 4;
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.5);
  doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
  cursorY += 4;

  // Metadata strip
  const generatedTimestamp = new Date().toLocaleString();
  const totalCount = options.totalCount ?? options.rows.length;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.25);
  doc.roundedRect(marginX, cursorY, contentWidth, 9, 1, 1, 'FD');

  doc.setFontSize(8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 116, 139);
  const filterLabel = `${options.dateRangePrefix || 'Period / Filter'}: ${sanitizePdfText(
    options.dateRangeLabel || 'All Available Records'
  )}`;
  doc.text(filterLabel, marginX + 3, cursorY + 5.7, { maxWidth: contentWidth * 0.45 });

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.text(
    `${options.totalRecordsLabel || 'Total Records'}: ${totalCount}`,
    marginX + contentWidth * 0.55,
    cursorY + 5.7
  );

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text(`Generated: ${generatedTimestamp}`, pageWidth - marginX - 3, cursorY + 5.7, {
    align: 'right',
  });
  cursorY += 12;

  // Optional Summary KPI Cards
  if (options.summaryItems && options.summaryItems.length > 0) {
    const items = options.summaryItems;
    const colsPerRow = Math.min(4, items.length);
    const gap = 3;
    const boxWidth = (contentWidth - gap * (colsPerRow - 1)) / colsPerRow;
    const boxHeight = 13;

    items.forEach((item, idx) => {
      const colIdx = idx % colsPerRow;
      const rowIdx = Math.floor(idx / colsPerRow);
      const bx = marginX + colIdx * (boxWidth + gap);
      const by = cursorY + rowIdx * (boxHeight + gap);

      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(bx, by, boxWidth, boxHeight, 1, 1, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.8);
      doc.setTextColor(100, 116, 139);
      doc.text(sanitizePdfText(item.label).toUpperCase(), bx + 3, by + 4.5, {
        maxWidth: boxWidth - 6,
      });

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(15, 23, 42);
      doc.text(sanitizePdfText(item.value), bx + 3, by + 10, {
        maxWidth: boxWidth - 6,
      });
    });

    const totalKpiRows = Math.ceil(items.length / colsPerRow);
    cursorY += totalKpiRows * (boxHeight + gap) + 1;
  }

  const columnStyles: Record<number, { halign?: 'left' | 'right' | 'center' }> = {};
  options.columns.forEach((col, index) => {
    if (col.align) {
      columnStyles[index] = { halign: col.align };
    }
  });

  const headRow = options.columns.map((col) => sanitizePdfText(col.label));
  const bodyRows =
    options.rows.length > 0
      ? options.rows.map((row) => options.columns.map((col) => sanitizePdfText(row[col.key])))
      : [[
          {
            content: 'No matching records for the selected filters.',
            colSpan: options.columns.length,
            styles: { halign: 'center' as const, textColor: [100, 116, 139] as [number, number, number] },
          },
        ]];

  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX, bottom: 16 },
    head: [headRow],
    body: bodyRows,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: orientation === 'landscape' ? 8 : 8.5,
      cellPadding: 2.3,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
      overflow: 'linebreak',
    },
    headStyles: {
      fillColor: [241, 245, 249],
      textColor: [51, 65, 85],
      fontStyle: 'bold',
      lineColor: [203, 213, 225],
      lineWidth: 0.25,
    },
    alternateRowStyles: {
      fillColor: [252, 253, 255],
    },
    columnStyles,
    didDrawPage: (hookData) => {
      const pageCount = doc.getNumberOfPages();
      const pageHeight = doc.internal.pageSize.getHeight();
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.2);
      doc.line(marginX, pageHeight - 12, pageWidth - marginX, pageHeight - 12);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      const footerLeft = sanitizePdfText(
        options.footerNote || `${options.institutionName} — Official System Generated Report`
      );
      doc.text(footerLeft, marginX, pageHeight - 7.5, { maxWidth: contentWidth * 0.65 });

      const footerRight = `${options.generatedBy ? `Prepared by ${sanitizePdfText(options.generatedBy)} · ` : ''}Page ${hookData.pageNumber} of ${pageCount}`;
      doc.text(footerRight, pageWidth - marginX, pageHeight - 7.5, { align: 'right' });
    },
  });

  // Update total page count cleanly across all pages
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    const pageHeight = doc.internal.pageSize.getHeight();
    doc.setFillColor(255, 255, 255);
    doc.rect(pageWidth - marginX - 55, pageHeight - 11, 55, 6, 'F');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    const footerRight = `${options.generatedBy ? `Prepared by ${sanitizePdfText(options.generatedBy)} · ` : ''}Page ${p} of ${totalPages}`;
    doc.text(footerRight, pageWidth - marginX, pageHeight - 7.5, { align: 'right' });
  }

  const dateSuffix = new Date().toISOString().slice(0, 10);
  triggerPdfDownload(doc, options.filename || `${options.title}-${dateSuffix}`);
}

export async function downloadFeeInvoicePdf(data: InvoicePdfData): Promise<void> {
  const { organization, invoice, items } = data;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  let cursorY = 14;

  const logoDataUrl = await loadImageAsPngDataUrl(organization.logo_url);
  const logoSize = 12;

  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, 'PNG', marginX, cursorY, logoSize, logoSize);
    } catch {
      drawMonogramBadge(doc, marginX, cursorY, logoSize, organization.name);
    }
  } else {
    drawMonogramBadge(doc, marginX, cursorY, logoSize, organization.name);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text(sanitizePdfText(organization.name), marginX + logoSize + 4, cursorY + 4.5, {
    maxWidth: contentWidth * 0.56,
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  const orgAddress = sanitizePdfText(organization.address || organization.email);
  const orgContact = sanitizePdfText(
    [organization.email, organization.phone].filter(Boolean).join(' · ')
  );
  doc.text(orgAddress, marginX + logoSize + 4, cursorY + 9, { maxWidth: contentWidth * 0.56 });
  doc.text(orgContact, marginX + logoSize + 4, cursorY + 13, { maxWidth: contentWidth * 0.56 });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text('OFFICIAL FEE RECEIPT', pageWidth - marginX, cursorY + 3.5, { align: 'right' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(sanitizePdfText(invoice.invoice_number), pageWidth - marginX, cursorY + 8.5, {
    align: 'right',
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(sanitizePdfText(invoice.internal_txn_id), pageWidth - marginX, cursorY + 13, {
    align: 'right',
  });

  cursorY += 18;
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.4);
  doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
  cursorY += 6;

  // Student & Payment Summary Grid
  const colW = contentWidth / 4;
  const infoBlocks: Array<{ label: string; value: string; sub?: string }> = [
    { label: 'Student Name', value: sanitizePdfText(invoice.student_name) },
    {
      label: 'Student ID & Roll',
      value: `${sanitizePdfText(invoice.student_code)} · Roll ${sanitizePdfText(invoice.roll_number)}`,
    },
    {
      label: 'Class / Section',
      value: `${sanitizePdfText(invoice.class_name)}${invoice.section_name ? ` (${sanitizePdfText(invoice.section_name)})` : ''}`,
    },
    {
      label: 'Payment Method',
      value: `${sanitizePdfText(invoice.payment_method).replace(/_/g, ' ').toUpperCase()} · ${sanitizePdfText(invoice.status).toUpperCase()}`,
      sub: invoice.bank_name
        ? `${sanitizePdfText(invoice.bank_name)} (${sanitizePdfText(invoice.bank_account_number)})`
        : undefined,
    },
  ];

  infoBlocks.forEach((blk, idx) => {
    const bx = marginX + idx * colW;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(blk.label, bx, cursorY);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(blk.value, bx, cursorY + 4.5, { maxWidth: colW - 3 });

    if (blk.sub) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(100, 116, 139);
      doc.text(blk.sub, bx, cursorY + 10.5, { maxWidth: colW - 3 });
    }
  });

  cursorY += 16;

  const currency = organization.currency || 'BDT';
  const formatAmount = (amt: number) =>
    `${currency} ${Number(amt || 0).toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX, bottom: 20 },
    head: [['Fee Purpose', 'Code', 'Billing Period', 'Amount Paid']],
    body: items.map((item) => [
      sanitizePdfText(item.purpose_name),
      sanitizePdfText(item.purpose_code),
      sanitizePdfText(item.billing_period),
      formatAmount(item.paid_item_amount),
    ]),
    foot: [
      [
        {
          content: `Total Paid (${currency})`,
          colSpan: 3,
          styles: { halign: 'right' as const, fontStyle: 'bold' as const },
        },
        {
          content: formatAmount(invoice.total_amount),
          styles: { halign: 'right' as const, fontStyle: 'bold' as const },
        },
      ],
    ],
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 9,
      cellPadding: 2.8,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [248, 250, 252],
      textColor: [71, 85, 105],
      fontStyle: 'bold',
    },
    footStyles: {
      fillColor: [248, 250, 252],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
    },
    columnStyles: {
      3: { halign: 'right' },
    },
  });

  const lastTable = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable;
  const afterTableY = (lastTable?.finalY ?? cursorY + 30) + 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  const dateText = `Date: ${sanitizePdfText(invoice.created_at.slice(0, 19).replace('T', ' '))}`;
  doc.text(dateText, marginX, afterTableY);

  if (invoice.gateway_txn_id) {
    doc.text(
      `Gateway / Ref: ${sanitizePdfText(invoice.gateway_txn_id)}`,
      marginX + contentWidth * 0.42,
      afterTableY
    );
  }
  if (invoice.collected_by_name) {
    doc.text(
      `Collected / Verified By: ${sanitizePdfText(invoice.collected_by_name)}`,
      pageWidth - marginX,
      afterTableY,
      { align: 'right' }
    );
  }

  doc.setDrawColor(226, 232, 240);
  doc.line(marginX, pageHeight - 14, pageWidth - marginX, pageHeight - 14);
  doc.setFontSize(7.5);
  doc.text(`${sanitizePdfText(organization.name)} — Official Fee Payment Receipt`, marginX, pageHeight - 9);
  doc.text('Page 1 of 1', pageWidth - marginX, pageHeight - 9, { align: 'right' });

  triggerPdfDownload(doc, `Invoice-${invoice.invoice_number}`);
}

export interface StudentProfilePdfData {
  organization: {
    name: string;
    code?: string;
    email?: string;
    phone?: string;
    address?: string;
    logo_url?: string;
    currency?: string;
  };
  student: Record<string, unknown>;
  guardians?: Array<Record<string, unknown>>;
  enrollments?: Array<Record<string, unknown>>;
  results?: Array<Record<string, unknown>>;
  dues?: Array<Record<string, unknown>>;
  payments?: Array<Record<string, unknown>>;
}

function parseProfileDocuments(raw: unknown): Array<{ name: string; uploadDate?: string }> {
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((d) => ({
      name: String((d as Record<string, unknown>)?.name || 'Document'),
      uploadDate: (d as Record<string, unknown>)?.uploadDate
        ? String((d as Record<string, unknown>).uploadDate)
        : undefined,
    }));
  } catch {
    return [];
  }
}

export async function downloadStudentProfilePdf(data: StudentProfilePdfData): Promise<void> {
  const { organization, student, guardians = [], enrollments = [], results = [], dues = [], payments = [] } = data;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  let cursorY = 12;

  const [logoDataUrl, photoDataUrl] = await Promise.all([
    loadImageAsPngDataUrl(organization.logo_url),
    loadImageAsPngDataUrl(typeof student.photo_url === 'string' ? student.photo_url : undefined),
  ]);

  const logoSize = 12;
  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, 'PNG', marginX, cursorY, logoSize, logoSize);
    } catch {
      drawMonogramBadge(doc, marginX, cursorY, logoSize, organization.name);
    }
  } else {
    drawMonogramBadge(doc, marginX, cursorY, logoSize, organization.name);
  }

  const instTitle = sanitizePdfText(
    organization.code ? `${organization.name} (${organization.code})` : organization.name
  );
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.setTextColor(15, 23, 42);
  doc.text(instTitle, marginX + logoSize + 4, cursorY + 4.5, { maxWidth: contentWidth * 0.56 });

  const orgMetaLine = [organization.address, organization.phone, organization.email]
    .filter((v) => v && String(v).trim())
    .join(' · ');
  if (orgMetaLine) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(sanitizePdfText(orgMetaLine), marginX + logoSize + 4, cursorY + 9.5, {
      maxWidth: contentWidth * 0.56,
    });
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('OFFICIAL STUDENT PROFILE', pageWidth - marginX, cursorY + 4.5, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(`Generated: ${new Date().toLocaleString()}`, pageWidth - marginX, cursorY + 9.5, {
    align: 'right',
  });

  cursorY += logoSize + 4;
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.5);
  doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
  cursorY += 5;

  // Student Identity Summary Card
  const cardHeight = 28;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.roundedRect(marginX, cursorY, contentWidth, cardHeight, 1.5, 1.5, 'FD');

  const photoSize = 22;
  const photoX = marginX + 3;
  const photoY = cursorY + 3;
  const fullName = sanitizePdfText(student.full_name);

  if (photoDataUrl) {
    try {
      doc.addImage(photoDataUrl, 'PNG', photoX, photoY, photoSize, photoSize);
      doc.setDrawColor(203, 213, 225);
      doc.rect(photoX, photoY, photoSize, photoSize);
    } catch {
      drawMonogramBadge(doc, photoX, photoY, photoSize, fullName);
    }
  } else {
    drawMonogramBadge(doc, photoX, photoY, photoSize, fullName);
  }

  const textX = photoX + photoSize + 4.5;
  const textMaxW = contentWidth - photoSize - 10;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text(fullName, textX, cursorY + 7.5, { maxWidth: textMaxW * 0.65 });

  if (student.full_name_en && String(student.full_name_en).trim() && String(student.full_name_en) !== String(student.full_name)) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(`English Name: ${sanitizePdfText(student.full_name_en)}`, textX, cursorY + 12.2, {
      maxWidth: textMaxW * 0.65,
    });
  }

  const academicBadge = `${sanitizePdfText(student.academic_status || student.status || 'active').toUpperCase()} · ADMISSION: ${sanitizePdfText(student.admission_status || 'approved').toUpperCase()}`;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(30, 64, 175);
  doc.text(academicBadge, pageWidth - marginX - 3, cursorY + 7.5, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(51, 65, 85);
  const idLine = `Student ID: ${sanitizePdfText(student.student_code)}   |   Admission No: ${sanitizePdfText(student.admission_number)}   |   Roll No: ${sanitizePdfText(student.roll_number)}`;
  doc.text(idLine, textX, cursorY + 18, { maxWidth: textMaxW });

  const classLine = `Academic Year: ${sanitizePdfText(student.session_name || 'Current')}   |   Class: ${sanitizePdfText(student.class_name || 'Unassigned')}${student.section_name ? ` (${sanitizePdfText(student.section_name)})` : ''}   |   Group / Shift: ${sanitizePdfText(student.group_name)} / ${sanitizePdfText(student.shift_name)}`;
  doc.text(classLine, textX, cursorY + 23.2, { maxWidth: textMaxW });

  cursorY += cardHeight + 5;

  const renderKeyValueSection = (sectionTitle: string, pairs: Array<[string, unknown]>) => {
    const bodyRows: Array<
      Array<{ content: string; styles?: { fontStyle?: 'bold' | 'normal'; fillColor?: [number, number, number]; textColor?: [number, number, number] } }>
    > = [];

    for (let i = 0; i < pairs.length; i += 2) {
      const left = pairs[i];
      const right = pairs[i + 1];
      bodyRows.push([
        {
          content: left[0],
          styles: { fontStyle: 'bold', fillColor: [248, 250, 252], textColor: [71, 85, 105] },
        },
        { content: sanitizePdfText(left[1]) },
        {
          content: right ? right[0] : '',
          styles: { fontStyle: 'bold', fillColor: [248, 250, 252], textColor: [71, 85, 105] },
        },
        { content: right ? sanitizePdfText(right[1]) : '' },
      ]);
    }

    autoTable(doc, {
      startY: cursorY,
      margin: { left: marginX, right: marginX, bottom: 16 },
      head: [[{ content: sectionTitle, colSpan: 4 }]],
      body: bodyRows,
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 8.2,
        cellPadding: 2.1,
        textColor: [30, 41, 59],
        lineColor: [226, 232, 240],
        lineWidth: 0.2,
        overflow: 'linebreak',
      },
      headStyles: {
        fillColor: [15, 23, 42],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 8.5,
      },
      columnStyles: {
        0: { cellWidth: contentWidth * 0.2 },
        1: { cellWidth: contentWidth * 0.3 },
        2: { cellWidth: contentWidth * 0.2 },
        3: { cellWidth: contentWidth * 0.3 },
      },
    });

    const lastTable = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable;
    cursorY = (lastTable?.finalY ?? cursorY + 20) + 4;
  };

  renderKeyValueSection('1. Personal Information', [
    ['Student Name', student.full_name],
    ['Name (English)', student.full_name_en || student.full_name],
    ['Login User ID', student.login_user_id],
    [
      'Portal Password',
      student.portal_password
        ? Number(student.password_changed_by_student) === 1
          ? `${String(student.portal_password)} (Initial — changed by student)`
          : String(student.portal_password)
        : Number(student.password_changed_by_student) === 1
          ? 'Changed by student'
          : undefined,
    ],
    ['Date of Birth', student.date_of_birth],
    ['Gender', student.gender],
    ['Blood Group', student.blood_group],
    ['Religion', student.religion],
    ['Nationality', student.nationality],
    ['Birth Reg. No', student.birth_reg_no],
    ['Student Mobile', student.mobile || student.guardian_phone],
    ['Email Address', student.email],
    ['Previous Institution', student.previous_institution],
    ['Profile Created', typeof student.created_at === 'string' ? student.created_at.slice(0, 10) : student.created_at],
  ]);

  renderKeyValueSection('2. Academic Information', [
    ['Academic Year', student.session_name || 'Current Session'],
    ['Admission Date', student.admission_date || student.enrollment_date],
    ['Class', student.class_name || 'Unassigned'],
    ['Section', student.section_name],
    ['Group', student.group_name],
    ['Shift', student.shift_name],
    ['Roll Number', student.roll_number],
    ['Enrollment Date', student.enrollment_date],
    ['Academic Status', student.academic_status || student.status || 'active'],
    ['Admission Status', student.admission_status || 'approved'],
  ]);

  renderKeyValueSection('3. Guardian & Family Information', [
    ["Father's Name", student.father_name],
    ["Father's Mobile", student.father_mobile],
    ["Mother's Name", student.mother_name],
    ["Mother's Mobile", student.mother_mobile],
    ['Guardian Name', student.guardian_name],
    ['Relationship', student.guardian_relation],
    ['Guardian Mobile', student.guardian_phone],
    ['Guardian Email', student.guardian_email],
    ['Emergency Contact', student.emergency_contact],
    ['Guardian Address', student.guardian_address],
    [
      'Linked Accounts',
      guardians.length > 0
        ? guardians
            .map((g) => `${sanitizePdfText(g.full_name)} (${sanitizePdfText(g.relationship)})`)
            .join(', ')
        : 'None linked',
    ],
    ['Account Status', student.status || 'active'],
  ]);

  const parsedDocs = parseProfileDocuments(student.documents_json);
  renderKeyValueSection('4. Address & Additional Information', [
    ['Present Address', student.present_address],
    ['Permanent Address', student.permanent_address],
    ['District', student.district],
    ['Upazila', student.upazila],
    ['Village / Area', student.village_area],
    [
      'Attached Documents',
      parsedDocs.length > 0
        ? parsedDocs.map((d) => (d.uploadDate ? `${d.name} (${d.uploadDate})` : d.name)).join(', ')
        : 'None attached',
    ],
    ['Student Notes', student.notes],
    ['Remarks', student.remarks],
  ]);

  if (enrollments.length > 0) {
    autoTable(doc, {
      startY: cursorY,
      margin: { left: marginX, right: marginX, bottom: 16 },
      head: [['Enrollment Session', 'Class', 'Section', 'Roll No', 'Status']],
      body: enrollments.map((en) => [
        sanitizePdfText(en.session_name),
        sanitizePdfText(en.class_name),
        sanitizePdfText(en.section_name),
        sanitizePdfText(en.roll_number),
        sanitizePdfText(en.status).toUpperCase(),
      ]),
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 8, cellPadding: 2, textColor: [30, 41, 59], lineColor: [226, 232, 240], lineWidth: 0.2 },
      headStyles: { fillColor: [241, 245, 249], textColor: [51, 65, 85], fontStyle: 'bold' },
    });
    const lastTable = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable;
    cursorY = (lastTable?.finalY ?? cursorY + 20) + 4;
  }

  if (results.length > 0) {
    autoTable(doc, {
      startY: cursorY,
      margin: { left: marginX, right: marginX, bottom: 16 },
      head: [['Examination', 'Session', 'Obtained / Full', 'Percentage', 'GPA / Grade', 'Result']],
      body: results.map((r) => [
        sanitizePdfText(r.examination_name),
        sanitizePdfText(r.session_name),
        `${sanitizePdfText(r.total_obtained)} / ${sanitizePdfText(r.total_full)}`,
        `${sanitizePdfText(r.percentage)}%`,
        `${sanitizePdfText(r.gpa)} (${sanitizePdfText(r.grade)})`,
        sanitizePdfText(r.pass_fail).toUpperCase(),
      ]),
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 8, cellPadding: 2, textColor: [30, 41, 59], lineColor: [226, 232, 240], lineWidth: 0.2 },
      headStyles: { fillColor: [241, 245, 249], textColor: [51, 65, 85], fontStyle: 'bold' },
    });
    const lastTable = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable;
    cursorY = (lastTable?.finalY ?? cursorY + 20) + 4;
  }

  const currency = organization.currency || 'BDT';
  if (dues.length > 0) {
    autoTable(doc, {
      startY: cursorY,
      margin: { left: marginX, right: marginX, bottom: 16 },
      head: [['Fee Purpose', 'Billing Period', `Amount (${currency})`, `Paid (${currency})`, 'Status']],
      body: dues.map((d) => [
        sanitizePdfText(d.fee_name),
        sanitizePdfText(d.billing_period),
        Number(d.amount || 0).toLocaleString(),
        Number(d.paid_amount || 0).toLocaleString(),
        sanitizePdfText(d.status).toUpperCase(),
      ]),
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 8, cellPadding: 2, textColor: [30, 41, 59], lineColor: [226, 232, 240], lineWidth: 0.2 },
      headStyles: { fillColor: [241, 245, 249], textColor: [51, 65, 85], fontStyle: 'bold' },
      columnStyles: { 2: { halign: 'right' }, 3: { halign: 'right' } },
    });
    const lastTable = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable;
    cursorY = (lastTable?.finalY ?? cursorY + 20) + 4;
  }

  if (payments.length > 0) {
    autoTable(doc, {
      startY: cursorY,
      margin: { left: marginX, right: marginX, bottom: 16 },
      head: [['Invoice No', 'Method', `Amount (${currency})`, 'Date', 'Status']],
      body: payments.map((p) => [
        sanitizePdfText(p.invoice_number || p.internal_txn_id),
        sanitizePdfText(p.payment_method).replace(/_/g, ' ').toUpperCase(),
        Number(p.total_amount || 0).toLocaleString(),
        typeof p.created_at === 'string' ? p.created_at.slice(0, 10) : sanitizePdfText(p.created_at),
        sanitizePdfText(p.status).toUpperCase(),
      ]),
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 8, cellPadding: 2, textColor: [30, 41, 59], lineColor: [226, 232, 240], lineWidth: 0.2 },
      headStyles: { fillColor: [241, 245, 249], textColor: [51, 65, 85], fontStyle: 'bold' },
      columnStyles: { 2: { halign: 'right' } },
    });
  }

  // Stamp footer & total pages consistently across every page
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.line(marginX, pageHeight - 12, pageWidth - marginX, pageHeight - 12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `${sanitizePdfText(organization.name)} — Official Student Profile Dossier`,
      marginX,
      pageHeight - 7.5,
      { maxWidth: contentWidth * 0.7 }
    );
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, pageHeight - 7.5, {
      align: 'right',
    });
  }

  const fileIdentifier = sanitizePdfText(student.student_code || student.admission_number || student.full_name || 'record');
  triggerPdfDownload(doc, `Student-Profile-${fileIdentifier}`);
}

export interface StudentMarksheetPdfOptions {
  organization: {
    name: string;
    code?: string;
    email?: string;
    phone?: string;
    address?: string;
    logo_url?: string;
  } | null;
  student: {
    full_name: string;
    student_code?: string;
    admission_number?: string;
    roll_number?: string;
    father_name?: string;
    mother_name?: string;
  } | null;
  result: ResultRecord;
  enableMeritRank?: boolean;
}

export interface BulkMarksheetsPdfOptions {
  organization: StudentMarksheetPdfOptions['organization'];
  results: ResultRecord[];
  enableMeritRank?: boolean;
  filename?: string;
}

function renderStudentMarksheetToDoc(
  doc: jsPDF,
  params: {
    organization: StudentMarksheetPdfOptions['organization'];
    student: StudentMarksheetPdfOptions['student'];
    result: ResultRecord;
    enableMeritRank: boolean;
    logoDataUrl: string | null;
  }
): void {
  const { organization, student, result, enableMeritRank, logoDataUrl } = params;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  let cursorY = 14;

  const orgName = organization?.name || 'Academic Institution';
  const logoSize = 13;
  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, 'PNG', marginX, cursorY, logoSize, logoSize);
    } catch {
      drawMonogramBadge(doc, marginX, cursorY, logoSize, orgName);
    }
  } else {
    drawMonogramBadge(doc, marginX, cursorY, logoSize, orgName);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text(
    sanitizePdfText(organization?.code ? `${orgName} (${organization.code})` : orgName),
    marginX + logoSize + 4,
    cursorY + 4.5,
    { maxWidth: contentWidth * 0.56 }
  );

  const contactLine = [organization?.address, organization?.phone, organization?.email]
    .filter((v) => v && String(v).trim())
    .join(' · ');
  if (contactLine) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(sanitizePdfText(contactLine), marginX + logoSize + 4, cursorY + 9.8, {
      maxWidth: contentWidth * 0.56,
    });
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('OFFICIAL ACADEMIC MARKSHEET', pageWidth - marginX, cursorY + 4.5, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);
  const publishedStr = result.published_at
    ? `Published: ${sanitizePdfText(result.published_at.slice(0, 10))}`
    : `Generated: ${new Date().toISOString().slice(0, 10)}`;
  doc.text(publishedStr, pageWidth - marginX, cursorY + 9.8, { align: 'right' });

  cursorY += logoSize + 4;
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.5);
  doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
  cursorY += 5;

  // Student Details Box
  const studentName = student?.full_name || result.student_name;
  const studentCode = student?.student_code || result.student_code;
  const admissionNo = student?.admission_number || result.admission_number || '—';
  const rollNo =
    result.generated_roll_number && String(result.generated_roll_number).trim()
      ? String(result.generated_roll_number).trim()
      : result.roll_number || student?.roll_number || '—';

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.roundedRect(marginX, cursorY, contentWidth, 26, 1.5, 1.5, 'FD');

  const leftColX = marginX + 4;
  const rightColX = marginX + contentWidth * 0.52;

  const drawField = (x: number, y: number, label: string, val: string) => {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(label, x, y);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(sanitizePdfText(val), x + 28, y, { maxWidth: contentWidth * 0.45 - 28 });
  };

  drawField(leftColX, cursorY + 6, 'Student Name:', studentName);
  drawField(leftColX, cursorY + 12, 'Student ID:', studentCode);
  drawField(leftColX, cursorY + 18, 'Admission No:', admissionNo);
  drawField(leftColX, cursorY + 23.5, 'Roll Number:', rollNo);

  drawField(rightColX, cursorY + 6, 'Examination:', result.examination_name);
  drawField(rightColX, cursorY + 12, 'Academic Session:', result.session_name);
  drawField(
    rightColX,
    cursorY + 18,
    'Class / Section:',
    `${result.class_name}${result.section_name ? ` (${result.section_name})` : ''}`
  );
  drawField(
    rightColX,
    cursorY + 23.5,
    'Father / Guardian:',
    student?.father_name || student?.mother_name || '—'
  );

  cursorY += 31;

  // Subject-wise Marks Table
  const subjects = result.subject_marks || [];
  const hasAnyPractical = subjects.some((s) => Boolean(s.has_practical) || Number(s.practical_marks || 0) > 0);

  const head = hasAnyPractical
    ? [['Subject', 'Full', 'Pass', 'Theory', 'Practical', 'Obtained', 'Grade', 'GPA', 'Status']]
    : [['Subject', 'Full Marks', 'Pass Marks', 'Obtained Marks', 'Grade', 'GPA', 'Status']];

  const body =
    subjects.length > 0
      ? subjects.map((sm) => {
          const passed = sm.subject_pass_fail
            ? sm.subject_pass_fail
            : Number(sm.obtained_marks) >= Number(sm.pass_marks)
              ? 'Pass'
              : 'Fail';
          const isOpt = Boolean(sm.is_optional) || String(sm.subject_type || '').toLowerCase() === 'optional';
          const subjLabel = `${sanitizePdfText(sm.subject_name)} (${sanitizePdfText(sm.subject_code)})${isOpt ? ' [4th / Optional]' : ''}`;
          if (hasAnyPractical) {
            return [
              subjLabel,
              String(sm.full_marks),
              String(sm.pass_marks),
              sm.has_practical ? String(sm.theory_marks ?? 0) : '—',
              sm.has_practical ? String(sm.practical_marks ?? 0) : '—',
              String(sm.obtained_marks),
              sanitizePdfText(sm.subject_grade || '—'),
              sm.subject_gpa !== undefined ? Number(sm.subject_gpa).toFixed(2) : '—',
              passed,
            ];
          }
          return [
            subjLabel,
            String(sm.full_marks),
            String(sm.pass_marks),
            String(sm.obtained_marks),
            sanitizePdfText(sm.subject_grade || '—'),
            sm.subject_gpa !== undefined ? Number(sm.subject_gpa).toFixed(2) : '—',
            passed,
          ];
        })
      : [[{ content: 'No subject marks recorded.', colSpan: hasAnyPractical ? 9 : 7 }]];

  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX, bottom: 38 },
    head,
    body,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8.5,
      cellPadding: 2.5,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    columnStyles: hasAnyPractical
      ? {
          1: { halign: 'right' },
          2: { halign: 'right' },
          3: { halign: 'right' },
          4: { halign: 'right' },
          5: { halign: 'right', fontStyle: 'bold' },
          6: { halign: 'center' },
          7: { halign: 'right' },
          8: { halign: 'center' },
        }
      : {
          1: { halign: 'right' },
          2: { halign: 'right' },
          3: { halign: 'right', fontStyle: 'bold' },
          4: { halign: 'center' },
          5: { halign: 'right' },
          6: { halign: 'center' },
        },
  });

  const lastTable = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable;
  cursorY = (lastTable?.finalY ?? cursorY + 35) + 6;

  // Ensure summary grid + signatures fit on the current page without clipping
  if (cursorY + 46 > pageHeight - 14) {
    doc.addPage();
    cursorY = 18;
  }

  // Result Summary Grid
  const bonusGpa = Number(result.optional_bonus_gpa || 0);
  const gpaLabel =
    bonusGpa > 0 && result.base_gpa !== null && result.base_gpa !== undefined
      ? `${Number(result.gpa || 0).toFixed(2)} (+${bonusGpa.toFixed(2)})`
      : Number(result.gpa || 0).toFixed(2);
  const summaryItems: Array<{ label: string; value: string }> = [
    { label: 'Total Marks', value: `${result.total_obtained} / ${result.total_full}` },
    { label: 'Percentage', value: `${Number(result.percentage || 0).toFixed(2)}%` },
    { label: 'GPA (5.0 Scale)', value: gpaLabel },
    { label: 'Final Grade', value: sanitizePdfText(result.grade) },
    { label: 'Final Status', value: sanitizePdfText(result.pass_fail).toUpperCase() },
  ];
  if (enableMeritRank && result.merit_rank) {
    summaryItems.push({ label: 'Merit Position', value: `#${result.merit_rank}` });
  }

  const cardGap = 2.5;
  const cardW = (contentWidth - cardGap * (summaryItems.length - 1)) / summaryItems.length;
  summaryItems.forEach((item, idx) => {
    const bx = marginX + idx * (cardW + cardGap);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.roundedRect(bx, cursorY, cardW, 14, 1, 1, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(100, 116, 139);
    doc.text(item.label.toUpperCase(), bx + 2.5, cursorY + 4.8, { maxWidth: cardW - 5 });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(item.value, bx + 2.5, cursorY + 10.8, { maxWidth: cardW - 5 });
  });

  // Signatures Area
  const sigY = Math.max(cursorY + 28, pageHeight - 28);
  const sigLabels = ['Class Teacher', 'Exam Controller', 'Principal / Head of Institution'];
  const sigColW = contentWidth / 3;
  sigLabels.forEach((lbl, idx) => {
    const sx = marginX + idx * sigColW + 6;
    const ex = marginX + (idx + 1) * sigColW - 6;
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.3);
    doc.line(sx, sigY, ex, sigY);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text(lbl, (sx + ex) / 2, sigY + 4.5, { align: 'center' });
  });
}

function applyMarksheetFooters(doc: jsPDF, orgName: string): void {
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.line(marginX, pageHeight - 12, pageWidth - marginX, pageHeight - 12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`${sanitizePdfText(orgName)} — Official Academic Marksheet`, marginX, pageHeight - 7.5);
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, pageHeight - 7.5, { align: 'right' });
  }
}

export async function downloadStudentMarksheetPdf(options: StudentMarksheetPdfOptions): Promise<void> {
  const { organization, student, result, enableMeritRank = true } = options;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const orgName = organization?.name || 'Academic Institution';
  const logoDataUrl = await loadImageAsPngDataUrl(organization?.logo_url);

  renderStudentMarksheetToDoc(doc, {
    organization,
    student,
    result,
    enableMeritRank,
    logoDataUrl,
  });

  applyMarksheetFooters(doc, orgName);

  const studentCode = student?.student_code || result.student_code;
  triggerPdfDownload(doc, `Marksheet-${studentCode || 'student'}-${result.examination_name}`);
}

export async function downloadAllStudentMarksheetsPdf(options: BulkMarksheetsPdfOptions): Promise<void> {
  const { organization, results, enableMeritRank = true, filename } = options;
  if (!results || results.length === 0) return;

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const orgName = organization?.name || 'Academic Institution';
  const logoDataUrl = await loadImageAsPngDataUrl(organization?.logo_url);

  results.forEach((result, index) => {
    if (index > 0) {
      doc.addPage();
    }
    renderStudentMarksheetToDoc(doc, {
      organization,
      student: {
        full_name: result.student_name,
        student_code: result.student_code,
        admission_number: result.admission_number,
        roll_number: result.roll_number,
      },
      result,
      enableMeritRank,
      logoDataUrl,
    });
  });

  applyMarksheetFooters(doc, orgName);

  triggerPdfDownload(doc, filename || `All-Results-Marksheets-${new Date().toISOString().slice(0, 10)}`);
}

export async function downloadTabulationSheetPdf(data: TabulationResponse): Promise<void> {
  const { organization, exam, enableMeritRank, subjects, students, summary } = data;
  const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 10;
  const contentWidth = pageWidth - marginX * 2;
  let cursorY = 11;

  const orgName = organization?.name || 'Academic Institution';
  const logoDataUrl = await loadImageAsPngDataUrl(organization?.logo_url);
  const logoSize = 11;

  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, 'PNG', marginX, cursorY, logoSize, logoSize);
    } catch {
      drawMonogramBadge(doc, marginX, cursorY, logoSize, orgName);
    }
  } else {
    drawMonogramBadge(doc, marginX, cursorY, logoSize, orgName);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text(
    sanitizePdfText(organization?.code ? `${orgName} (${organization.code})` : orgName),
    marginX + logoSize + 4,
    cursorY + 4.2,
    { maxWidth: contentWidth * 0.55 }
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(
    sanitizePdfText(
      `Session: ${exam.session_name || ''} · Class: ${exam.class_name || ''}${exam.section_name ? ` (${exam.section_name})` : ''} · Mode: ${(exam.delivery_mode || 'offline').toUpperCase()}`
    ),
    marginX + logoSize + 4,
    cursorY + 9.2,
    { maxWidth: contentWidth * 0.55 }
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text('CONSOLIDATED TABULATION SHEET', pageWidth - marginX, cursorY + 4.2, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(sanitizePdfText(exam.name), pageWidth - marginX, cursorY + 9.2, { align: 'right' });

  cursorY += logoSize + 3.5;
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.45);
  doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
  cursorY += 3.5;

  // Summary strip
  const kpis = [
    `Students: ${summary.totalStudents}`,
    `Appeared: ${summary.appearedStudents}`,
    `Passed: ${summary.passedStudents}`,
    `Failed: ${summary.failedStudents}`,
    `Pass Rate: ${summary.passPercentage}%`,
    `Highest Score: ${summary.highestMarks}`,
    `Highest GPA: ${Number(summary.highestGpa || 0).toFixed(2)}`,
  ];
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(marginX, cursorY, contentWidth, 8, 1, 1, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(30, 41, 59);
  doc.text(kpis.join('   |   '), marginX + 3, cursorY + 5.2, { maxWidth: contentWidth - 6 });
  cursorY += 10.5;

  const headRow = [
    'Roll',
    'Student',
    ...subjects.map((s) => {
      const isOpt = Boolean(s.is_optional) || String(s.subject_type || '').toLowerCase() === 'optional';
      return `${sanitizePdfText(s.subject_code || s.subject_name)}${isOpt ? ' [4th]' : ''}\n(${s.full_marks})`;
    }),
    'Total',
    '%',
    'GPA',
    'Grade',
    ...(enableMeritRank ? ['Rank'] : []),
    'Status',
  ];

  const bodyRows =
    students.length > 0
      ? students.map((st) => [
          sanitizePdfText(st.roll_number || '—'),
          `${sanitizePdfText(st.student_name)}\n${sanitizePdfText(st.student_code)}${st.section_name ? ` · ${sanitizePdfText(st.section_name)}` : ''}`,
          ...subjects.map((s) => {
            const cell = st.subjectMarks?.[s.subject_id];
            return cell && cell.obtained_marks !== null && cell.obtained_marks !== undefined
              ? `${cell.obtained_marks} (${cell.grade})`
              : '—';
          }),
          `${st.total_obtained}/${st.total_full}`,
          `${Number(st.percentage || 0).toFixed(1)}%`,
          Number(st.gpa || 0).toFixed(2),
          sanitizePdfText(st.grade),
          ...(enableMeritRank ? [st.merit_rank ? `#${st.merit_rank}` : '—'] : []),
          sanitizePdfText(st.pass_fail),
        ])
      : [[{ content: 'No students found for this tabulation view.', colSpan: headRow.length }]];

  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX, bottom: 14 },
    head: [headRow],
    body: bodyRows,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: subjects.length > 6 ? 7 : 7.8,
      cellPadding: 1.8,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
      valign: 'middle',
    },
    headStyles: {
      fillColor: [15, 23, 42],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      halign: 'center',
    },
    alternateRowStyles: {
      fillColor: [252, 253, 255],
    },
  });

  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.line(marginX, pageHeight - 10, pageWidth - marginX, pageHeight - 10);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(`${sanitizePdfText(orgName)} — Tabulation Sheet (${sanitizePdfText(exam.name)})`, marginX, pageHeight - 6);
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, pageHeight - 6, { align: 'right' });
  }

  triggerPdfDownload(doc, `Tabulation-${exam.class_name || 'class'}-${exam.name}`);
}

export async function downloadAcademicTranscriptPdf(
  history: StudentAcademicHistoryResponse
): Promise<void> {
  const { organization, student, timeline, enableMeritRank } = history;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  let cursorY = 13;

  const orgName = organization?.name || 'Academic Institution';
  const logoDataUrl = await loadImageAsPngDataUrl(organization?.logo_url);
  const logoSize = 12;

  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, 'PNG', marginX, cursorY, logoSize, logoSize);
    } catch {
      drawMonogramBadge(doc, marginX, cursorY, logoSize, orgName);
    }
  } else {
    drawMonogramBadge(doc, marginX, cursorY, logoSize, orgName);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12.5);
  doc.setTextColor(15, 23, 42);
  doc.text(
    sanitizePdfText(organization?.code ? `${orgName} (${organization.code})` : orgName),
    marginX + logoSize + 4,
    cursorY + 4.5,
    { maxWidth: contentWidth * 0.56 }
  );

  const contactLine = [organization?.address, organization?.phone, organization?.email]
    .filter((v) => v && String(v).trim())
    .join(' · ');
  if (contactLine) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(sanitizePdfText(contactLine), marginX + logoSize + 4, cursorY + 9.5, {
      maxWidth: contentWidth * 0.56,
    });
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('ACADEMIC HISTORY & TRANSCRIPT', pageWidth - marginX, cursorY + 4.5, {
    align: 'right',
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(`Generated: ${new Date().toISOString().slice(0, 10)}`, pageWidth - marginX, cursorY + 9.5, {
    align: 'right',
  });

  cursorY += logoSize + 4;
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.5);
  doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
  cursorY += 5;

  // Student Summary Card
  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX, bottom: 16 },
    head: [[{ content: 'Student Academic Profile Summary', colSpan: 4 }]],
    body: [
      ['Student Name', sanitizePdfText(student.full_name), 'Student ID', sanitizePdfText(student.student_code)],
      ['Admission No', sanitizePdfText(student.admission_number), 'Admission Date', sanitizePdfText(student.initial_admission_date || student.admission_date)],
      ["Father's Name", sanitizePdfText(student.father_name), "Mother's Name", sanitizePdfText(student.mother_name)],
      ['Initial Class', sanitizePdfText(student.initial_class_name), 'Current Class', `${sanitizePdfText(student.current_class_name)}${student.current_section_name ? ` (${sanitizePdfText(student.current_section_name)})` : ''}`],
      ['Current Session', sanitizePdfText(student.current_session_name), 'Current Status', sanitizePdfText(student.academic_status || student.status).toUpperCase()],
    ],
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8.2,
      cellPadding: 2,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: contentWidth * 0.2 },
      1: { cellWidth: contentWidth * 0.3 },
      2: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: contentWidth * 0.2 },
      3: { cellWidth: contentWidth * 0.3 },
    },
  });

  cursorY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY + 35) + 5;

  // Chronological Academic Timeline Table
  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX, bottom: 16 },
    head: [['Session', 'Class & Section', 'Roll', 'Academic Status', 'Progression Decision']],
    body:
      timeline.length > 0
        ? timeline.map((item) => [
            sanitizePdfText(item.session_name),
            `${sanitizePdfText(item.class_name)}${item.section_name ? ` (${sanitizePdfText(item.section_name)})` : ''}`,
            sanitizePdfText(item.roll_number),
            sanitizePdfText(item.academic_status).toUpperCase(),
            item.promotion_decision
              ? `${sanitizePdfText(item.promotion_decision.decision).toUpperCase()} -> ${sanitizePdfText(item.promotion_decision.to_class_name)} (${sanitizePdfText(item.promotion_decision.to_session_name)})`
              : item.is_current
                ? 'CURRENT ENROLLMENT'
                : sanitizePdfText(item.entry_event),
          ])
        : [[{ content: 'No academic timeline records found.', colSpan: 5 }]],
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8,
      cellPadding: 2,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold' },
  });

  cursorY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY + 30) + 6;

  // Examination-by-examination subject breakdown
  for (const ses of timeline) {
    if (!ses.examinations || ses.examinations.length === 0) continue;
    for (const exam of ses.examinations) {
      if (cursorY > pageHeight - 55) {
        doc.addPage();
        cursorY = 14;
      }

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(15, 23, 42);
      doc.text(
        sanitizePdfText(
          `${ses.session_name} | ${ses.class_name} - ${exam.examination_name} (${exam.pass_fail}, GPA ${Number(exam.gpa || 0).toFixed(2)}, Grade ${exam.grade}, ${Number(exam.percentage || 0).toFixed(1)}%${enableMeritRank && exam.merit_rank ? `, Rank #${exam.merit_rank}` : ''})`
        ),
        marginX,
        cursorY,
        { maxWidth: contentWidth }
      );
      cursorY += 3;

      const subjects = exam.subject_marks || [];
      autoTable(doc, {
        startY: cursorY,
        margin: { left: marginX, right: marginX, bottom: 16 },
        head: [['Subject', 'Full Marks', 'Pass Marks', 'Obtained', 'Grade', 'GPA', 'Status']],
        body:
          subjects.length > 0
            ? subjects.map((sm) => {
                const isOpt = Boolean(sm.is_optional) || String(sm.subject_type || '').toLowerCase() === 'optional';
                return [
                  `${sanitizePdfText(sm.subject_name)} (${sanitizePdfText(sm.subject_code)})${isOpt ? ' [4th / Optional]' : ''}`,
                  String(sm.full_marks),
                  String(sm.pass_marks),
                  String(sm.obtained_marks),
                  sanitizePdfText(sm.subject_grade || '—'),
                  sm.subject_gpa !== undefined ? Number(sm.subject_gpa).toFixed(2) : '—',
                  sanitizePdfText(sm.subject_pass_fail || (Number(sm.obtained_marks) >= Number(sm.pass_marks) ? 'Pass' : 'Fail')),
                ];
              })
            : [[{ content: 'No subject-wise marks recorded.', colSpan: 7 }]],
        foot: [
          [
            { content: 'Examination Summary', styles: { fontStyle: 'bold' as const } },
            { content: String(exam.total_full), styles: { halign: 'right' as const, fontStyle: 'bold' as const } },
            { content: '—', styles: { halign: 'right' as const } },
            { content: String(exam.total_obtained), styles: { halign: 'right' as const, fontStyle: 'bold' as const } },
            { content: sanitizePdfText(exam.grade), styles: { halign: 'center' as const, fontStyle: 'bold' as const } },
            { content: Number(exam.gpa || 0).toFixed(2), styles: { halign: 'right' as const, fontStyle: 'bold' as const } },
            { content: sanitizePdfText(exam.pass_fail).toUpperCase(), styles: { halign: 'center' as const, fontStyle: 'bold' as const } },
          ],
        ],
        theme: 'grid',
        styles: {
          font: 'helvetica',
          fontSize: 7.8,
          cellPadding: 1.9,
          textColor: [30, 41, 59],
          lineColor: [226, 232, 240],
          lineWidth: 0.2,
        },
        headStyles: { fillColor: [241, 245, 249], textColor: [51, 65, 85], fontStyle: 'bold' },
        footStyles: { fillColor: [248, 250, 252], textColor: [15, 23, 42], fontStyle: 'bold' },
        columnStyles: {
          1: { halign: 'right' },
          2: { halign: 'right' },
          3: { halign: 'right', fontStyle: 'bold' },
          4: { halign: 'center' },
          5: { halign: 'right' },
          6: { halign: 'center' },
        },
      });
      cursorY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY + 28) + 6;
    }
  }

  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.2);
    doc.line(marginX, pageHeight - 12, pageWidth - marginX, pageHeight - 12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `${sanitizePdfText(orgName)} — Official Academic History (${sanitizePdfText(student.student_code)})`,
      marginX,
      pageHeight - 7.5
    );
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, pageHeight - 7.5, { align: 'right' });
  }

  triggerPdfDownload(doc, `Academic-History-${student.student_code || student.full_name || 'student'}`);
}

export interface CredentialsSlipPdfOptions {
  organizationName: string;
  title: string;
  subtitle?: string;
  fullName: string;
  roleOrClassLabel: string;
  roleOrClassValue: string;
  loginUserId: string;
  temporaryPassword: string;
  studentCode?: string;
  admissionNumber?: string;
  employeeCode?: string;
  email?: string;
}

export function downloadCredentialsSlipPdf(options: CredentialsSlipPdfOptions): void {
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 18;
  const contentWidth = pageWidth - marginX * 2;
  let y = 20;

  doc.setDrawColor(203, 213, 225);
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(marginX, y, contentWidth, 125, 2, 2, 'FD');

  y += 10;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(100, 116, 139);
  doc.text(sanitizePdfText(options.organizationName).toUpperCase(), marginX + 8, y);

  y += 6.5;
  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text(sanitizePdfText(options.title), marginX + 8, y);

  if (options.subtitle) {
    y += 5.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(sanitizePdfText(options.subtitle), marginX + 8, y, { maxWidth: contentWidth - 16 });
  }

  y += 8;
  doc.setDrawColor(226, 232, 240);
  doc.line(marginX + 8, y, marginX + contentWidth - 8, y);

  const infoRows: string[][] = [
    ['Full Name', sanitizePdfText(options.fullName), options.roleOrClassLabel, sanitizePdfText(options.roleOrClassValue)],
  ];
  if (options.studentCode || options.admissionNumber) {
    infoRows.push([
      'Numeric Student ID',
      sanitizePdfText(options.studentCode),
      'Admission No',
      sanitizePdfText(options.admissionNumber),
    ]);
  }
  if (options.employeeCode || options.email) {
    infoRows.push([
      'Employee Code',
      sanitizePdfText(options.employeeCode),
      'Email',
      sanitizePdfText(options.email),
    ]);
  }
  infoRows.push([
    'Login User ID',
    sanitizePdfText(options.loginUserId),
    'Temporary Password',
    sanitizePdfText(options.temporaryPassword),
  ]);

  autoTable(doc, {
    startY: y + 5,
    margin: { left: marginX + 8, right: marginX + 8 },
    body: infoRows,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 9,
      cellPadding: 3,
      textColor: [15, 23, 42],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 34 },
      2: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: 34 },
    },
  });

  triggerPdfDownload(doc, `Portal-Credentials-${options.loginUserId || options.fullName || 'user'}`);
}

const SERVICE_EVENT_LABELS: Record<string, string> = {
  appointment: 'Initial Appointment',
  promotion: 'Promotion',
  salary_increment: 'Salary Increment',
  designation_change: 'Designation Change',
  department_transfer: 'Department Transfer',
  other: 'Employment Update',
};

function formatPdfBdt(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
  return `BDT ${Number(value).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

export async function downloadEmployeeServiceBookPdf(payload: EmployeeServiceBookPayload): Promise<void> {
  const { organization, employee, promotions, increments, timeline } = payload;
  const orgName = organization?.name || 'Institution';
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  let cursorY = 14;

  const [logoPng, empPhotoPng] = await Promise.all([
    loadImageAsPngDataUrl(organization?.logo_url),
    loadImageAsPngDataUrl(employee.photo_url),
  ]);

  const logoSize = 13;
  if (logoPng) {
    try {
      doc.addImage(logoPng, 'PNG', marginX, cursorY, logoSize, logoSize);
    } catch {
      drawMonogramBadge(doc, marginX, cursorY, logoSize, orgName);
    }
  } else {
    drawMonogramBadge(doc, marginX, cursorY, logoSize, orgName);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text(sanitizePdfText(orgName), marginX + logoSize + 4, cursorY + 4.8, {
    maxWidth: contentWidth * 0.56,
  });

  const contactLine = [organization?.address, organization?.phone, organization?.email]
    .filter(Boolean)
    .join(' | ');
  if (contactLine) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(100, 116, 139);
    doc.text(sanitizePdfText(contactLine), marginX + logoSize + 4, cursorY + 9.8, {
      maxWidth: contentWidth * 0.56,
    });
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('EMPLOYEE SERVICE BOOK', pageWidth - marginX, cursorY + 4.5, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(100, 116, 139);
  doc.text(`Generated: ${new Date().toISOString().slice(0, 10)}`, pageWidth - marginX, cursorY + 9.5, {
    align: 'right',
  });

  cursorY += logoSize + 4;
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.5);
  doc.line(marginX, cursorY, pageWidth - marginX, cursorY);
  cursorY += 5;

  // Employee Profile Header Strip with optional Photo
  const photoBox = 16;
  if (empPhotoPng) {
    try {
      doc.addImage(empPhotoPng, 'PNG', marginX, cursorY, photoBox, photoBox);
    } catch {
      drawMonogramBadge(doc, marginX, cursorY, photoBox, employee.full_name);
    }
  } else {
    drawMonogramBadge(doc, marginX, cursorY, photoBox, employee.full_name);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11.5);
  doc.setTextColor(15, 23, 42);
  doc.text(sanitizePdfText(employee.full_name), marginX + photoBox + 4, cursorY + 5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `Employee ID: ${sanitizePdfText(employee.employee_code)}  |  ${sanitizePdfText(employee.designation)}${employee.department ? ` (${sanitizePdfText(employee.department)})` : ''}`,
    marginX + photoBox + 4,
    cursorY + 10.2
  );
  doc.text(
    `Role: ${sanitizePdfText(employee.role_display)}  |  Status: ${sanitizePdfText(employee.employment_status).toUpperCase()}`,
    marginX + photoBox + 4,
    cursorY + 14.8
  );

  cursorY += photoBox + 4;

  // Section 1: Basic Information Table
  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX, bottom: 16 },
    head: [[{ content: '1. Employee Basic & Service Summary', colSpan: 4 }]],
    body: [
      ['Employee Name', sanitizePdfText(employee.full_name), 'Employee ID', sanitizePdfText(employee.employee_code)],
      ['Current Designation', sanitizePdfText(employee.designation), 'Department', sanitizePdfText(employee.department || 'General')],
      ['Joining Date', sanitizePdfText(employee.joining_date), 'Employment Status', sanitizePdfText(employee.employment_status).toUpperCase()],
      ['Initial Monthly Salary', formatPdfBdt(employee.initial_salary), 'Current Monthly Salary', formatPdfBdt(employee.current_salary)],
      ['Email', sanitizePdfText(employee.email), 'Phone / Mobile', sanitizePdfText(employee.mobile)],
    ],
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8.2,
      cellPadding: 2.1,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: 'bold' },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: contentWidth * 0.22 },
      1: { cellWidth: contentWidth * 0.28 },
      2: { fontStyle: 'bold', fillColor: [248, 250, 252], cellWidth: contentWidth * 0.22 },
      3: { cellWidth: contentWidth * 0.28 },
    },
  });

  cursorY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY + 35) + 5;

  // Section 2: Promotion History
  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX, bottom: 16 },
    head: [[{ content: '2. Promotion History', colSpan: 5 }], ['Effective Date', 'Previous -> New Designation', 'Department', 'Reason & Comments', 'Authority / Doc']],
    body:
      promotions.length > 0
        ? promotions.map((p) => [
            sanitizePdfText(p.effective_date),
            `${sanitizePdfText(p.previous_designation)} -> ${sanitizePdfText(p.new_designation)}`,
            p.new_department || p.previous_department
              ? `${sanitizePdfText(p.previous_department || '—')} -> ${sanitizePdfText(p.new_department || '—')}`
              : '—',
            sanitizePdfText([p.reason, p.comments].filter(Boolean).join(' — ')),
            sanitizePdfText([p.approved_by_name || p.created_by_name, p.supporting_document ? `Doc: ${p.supporting_document}` : ''].filter(Boolean).join(' | ')),
          ])
        : [[{ content: 'No promotion records recorded.', colSpan: 5 }]],
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.9,
      cellPadding: 2,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold' },
  });

  cursorY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY + 25) + 5;

  // Section 3: Approved Salary Increment History
  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX, bottom: 16 },
    head: [[{ content: '3. Approved Salary Increment History', colSpan: 6 }], ['Effective Date', 'Previous Salary', 'Increment', 'New Salary', 'Reason', 'Approved By / Status']],
    body:
      increments.length > 0
        ? increments.map((inc) => {
            const diff =
              inc.previous_salary !== null && inc.new_salary !== null
                ? Number(inc.new_salary) - Number(inc.previous_salary)
                : null;
            return [
              sanitizePdfText(inc.effective_date),
              formatPdfBdt(inc.previous_salary),
              diff !== null ? `+${formatPdfBdt(diff)}` : '—',
              formatPdfBdt(inc.new_salary),
              sanitizePdfText(inc.reason),
              sanitizePdfText([inc.approval_status.toUpperCase(), inc.approved_by_name, inc.approved_at ? String(inc.approved_at).slice(0, 10) : ''].filter(Boolean).join(' | ')),
            ];
          })
        : [[{ content: 'No approved salary increments recorded.', colSpan: 6 }]],
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.9,
      cellPadding: 2,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold' },
  });

  cursorY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY + 25) + 5;

  // Section 4: Chronological Employment History Timeline (Oldest to Latest for official book, or exact sorted order)
  const chronological = [...timeline].sort((a, b) => {
    const dCmp = String(a.effective_date).localeCompare(String(b.effective_date));
    return dCmp !== 0 ? dCmp : Number(a.id) - Number(b.id);
  });

  autoTable(doc, {
    startY: cursorY,
    margin: { left: marginX, right: marginX, bottom: 16 },
    head: [[{ content: '4. Complete Chronological Service History', colSpan: 5 }], ['Date', 'Event', 'Career / Salary Details', 'Reason & Notes', 'Source / Recorded By']],
    body:
      chronological.length > 0
        ? chronological.map((ev) => {
            const detailParts: string[] = [];
            if (ev.previous_designation || ev.new_designation) {
              detailParts.push(
                ev.previous_designation && ev.new_designation
                  ? `${ev.previous_designation} -> ${ev.new_designation}`
                  : ev.new_designation || ev.previous_designation
              );
            }
            if (ev.previous_department || ev.new_department) {
              if (ev.previous_department !== ev.new_department) {
                detailParts.push(`Dept: ${ev.previous_department || '—'} -> ${ev.new_department || '—'}`);
              } else if (ev.new_department) {
                detailParts.push(`Dept: ${ev.new_department}`);
              }
            }
            if (ev.previous_salary !== null || ev.new_salary !== null) {
              detailParts.push(
                ev.previous_salary !== null && ev.new_salary !== null
                  ? `${formatPdfBdt(ev.previous_salary)} -> ${formatPdfBdt(ev.new_salary)}`
                  : formatPdfBdt(ev.new_salary ?? ev.previous_salary)
              );
            }
            return [
              sanitizePdfText(ev.effective_date),
              sanitizePdfText(SERVICE_EVENT_LABELS[ev.event_type] || ev.event_type),
              sanitizePdfText(detailParts.join(' | ') || '—'),
              sanitizePdfText([ev.reason, ev.comments].filter(Boolean).join(' — ')),
              sanitizePdfText([ev.record_source === 'manual' ? 'Manual Entry' : 'System', ev.approved_by_name || ev.created_by_name].filter(Boolean).join(' | ')),
            ];
          })
        : [[{ content: 'No service events recorded.', colSpan: 5 }]],
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.7,
      cellPadding: 1.9,
      textColor: [30, 41, 59],
      lineColor: [226, 232, 240],
      lineWidth: 0.2,
    },
    headStyles: { fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold' },
  });

  cursorY = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? cursorY + 25) + 14;
  if (cursorY > pageHeight - 28) {
    doc.addPage();
    cursorY = 24;
  }

  // Authorized Signature Block
  const sigWidth = (contentWidth - 16) / 3;
  const sigLabels = ['Prepared By', 'Employee Signature', 'Authorized Signatory / Head'];
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.3);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105);

  sigLabels.forEach((label, idx) => {
    const sx = marginX + idx * (sigWidth + 8);
    doc.line(sx, cursorY + 8, sx + sigWidth, cursorY + 8);
    doc.text(label, sx + sigWidth / 2, cursorY + 12.5, { align: 'center' });
  });

  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `${sanitizePdfText(orgName)} — Employee Service Book (${sanitizePdfText(employee.employee_code)})`,
      marginX,
      pageHeight - 7.5
    );
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - marginX, pageHeight - 7.5, { align: 'right' });
  }

  triggerPdfDownload(doc, `Service-Book-${employee.employee_code || employee.full_name || 'employee'}`);
}

