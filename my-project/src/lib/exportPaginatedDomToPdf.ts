import html2canvas from "html2canvas";
import { jsPDF } from "jspdf";

/** CSS pixels to millimeters at 96dpi (browser px convention). */
function pxToMm(px: number): number {
  return (px * 25.4) / 96;
}

/**
 * Rasterizes each `.layout-page` under `pagesRoot` and builds a multi-page PDF.
 * Triggers an immediate file download (no print dialog).
 */
export async function exportPaginatedDomToPdf(
  pagesRoot: HTMLElement,
  downloadBaseName: string,
): Promise<void> {
  const pageEls = Array.from(
    pagesRoot.querySelectorAll<HTMLElement>(".layout-page"),
  );
  if (pageEls.length === 0) {
    throw new Error("Could not find document pages to export.");
  }

  const safeName =
    downloadBaseName.replace(/[/\\?%*:|"<>]/g, "-").trim() || "document";

  let pdf!: jsPDF;

  for (let i = 0; i < pageEls.length; i++) {
    const page = pageEls[i]!;
    const prevBoxShadow = page.style.boxShadow;
    const prevMargin = page.style.margin;
    page.style.boxShadow = "none";
    page.style.margin = "0";

    try {
      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      });

      const pW = Math.max(1, Math.round(page.offsetWidth));
      const pH = Math.max(1, Math.round(page.offsetHeight));
      const pageMmW = pxToMm(pW);
      const pageMmH = pxToMm(pH);
      const orientation = pageMmH >= pageMmW ? "portrait" : "landscape";

      const canvas = await html2canvas(page, {
        scale: 2,
        useCORS: true,
        allowTaint: false,
        backgroundColor: "#ffffff",
        logging: false,
      });

      const imgData = canvas.toDataURL("image/jpeg", 0.93);

      if (i === 0) {
        pdf = new jsPDF({
          unit: "mm",
          format: [pageMmW, pageMmH],
          orientation,
        });
      } else {
        pdf.addPage([pageMmW, pageMmH], orientation);
      }

      const destW = pdf.internal.pageSize.getWidth();
      const destH = pdf.internal.pageSize.getHeight();
      pdf.addImage(imgData, "JPEG", 0, 0, destW, destH, undefined, "FAST");
    } finally {
      page.style.boxShadow = prevBoxShadow;
      page.style.margin = prevMargin;
    }
  }

  pdf.save(`${safeName}.pdf`);
}
