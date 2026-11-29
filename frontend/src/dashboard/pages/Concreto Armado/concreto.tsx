import React, { useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { jsPDF } from "jspdf";
import {
  FileSpreadsheet,
  FileText,
  Download,
  RefreshCw,
  ShieldCheck,
  AlertTriangle,
  Layers,
  Columns,
  Box,
} from "lucide-react";

const VARILLAS = [
  { id: "3/8", label: 'Ø 3/8"', diamCm: 0.95, areaCm2: 0.71, pesoKgM: 0.56 },
  { id: "1/2", label: 'Ø 1/2"', diamCm: 1.27, areaCm2: 1.29, pesoKgM: 0.994 },
  { id: "5/8", label: 'Ø 5/8"', diamCm: 1.59, areaCm2: 1.99, pesoKgM: 1.552 },
  { id: "3/4", label: 'Ø 3/4"', diamCm: 1.91, areaCm2: 2.84, pesoKgM: 2.235 },
  { id: "1", label: 'Ø 1"', diamCm: 2.54, areaCm2: 5.1, pesoKgM: 3.973 },
];

const ESTRIBOS = [
  { id: "3/8", label: 'Ø 3/8"', diamCm: 0.95, areaCm2: 0.71, pesoKgM: 0.56 },
  { id: "1/2", label: 'Ø 1/2"', diamCm: 1.27, areaCm2: 1.29, pesoKgM: 0.994 },
];

// --- CÁLCULO E.060: VIGA RECTANGULAR (FLEXIÓN Y CORTE) ---
function calcularVigaE060(p) {
  const b = Number(p.b); // cm
  const h = Number(p.h); // cm
  const r = Number(p.r); // cm
  const fc = Number(p.fc); // kg/cm2
  const fy = Number(p.fy); // kg/cm2
  const muTonM = Number(p.mu); // ton-m
  const vuTon = Number(p.vu); // ton
  const luzM = Number(p.luz); // m

  const varLong = VARILLAS.find((v) => v.id === p.varLong) || VARILLAS[2];
  const varEst = ESTRIBOS.find((v) => v.id === p.varEst) || ESTRIBOS[0];

  if (b < 15 || h < 20 || r < 2 || fc <= 0 || fy <= 0 || muTonM < 0 || vuTon < 0) {
    return { error: "Verifica dimensiones (b >= 15 cm, h >= 20 cm) y cargas válidas." };
  }

  // Factor beta_1 según Art. 10.2.7.3 E.060
  const beta1 = fc <= 280 ? 0.85 : Math.max(0.65, 0.85 - (0.05 * (fc - 280)) / 70);

  // Peralte efectivo d (cm)
  const d = h - r - varEst.diamCm - varLong.diamCm / 2;
  if (d <= 5) return { error: "Peralte efectivo insuficiente." };

  // Diseño por flexión (phi = 0.90)
  const phiFlex = 0.9;
  const muKgCm = muTonM * 100000;
  const rn = muKgCm / (phiFlex * b * d * d);
  const term = 1 - (2 * rn) / (0.85 * fc);

  let fallaSeccion = false;
  let rhoReq = 0;
  if (term <= 0) {
    fallaSeccion = true;
    rhoReq = 0.025;
  } else {
    rhoReq = ((0.85 * fc) / fy) * (1 - Math.sqrt(term));
  }

  const asReq = rhoReq * b * d;

  // Acero mínimo Art. 10.5.1 E.060: As_min = (0.7 * sqrt(f'c) / fy) * b * d
  const asMin = ((0.7 * Math.sqrt(fc)) / fy) * b * d;

  // Cuantía balanceada y máxima (Art. 10.3.4 E.060: As_max = 0.75 * As_b)
  const rhoBal = ((0.85 * fc * beta1) / fy) * (6000 / (6000 + fy));
  const asMax = 0.75 * rhoBal * b * d;

  const asDiseno = Math.max(asReq, asMin);
  const excedeAsMax = asDiseno > asMax;

  // Número de varillas inferiores
  const nVarInf = Math.max(2, Math.ceil(asDiseno / varLong.areaCm2));
  const asColocado = nVarInf * varLong.areaCm2;

  // Verificación de separación libre horizontal entre varillas (Art. 7.6.1 E.060 >= 2.5 cm o db)
  const espacioDisponible = b - 2 * r - 2 * varEst.diamCm - nVarInf * varLong.diamCm;
  const sepLibreCm = nVarInf > 1 ? espacioDisponible / (nVarInf - 1) : espacioDisponible;
  const sepMinNorma = Math.max(2.5, varLong.diamCm);
  const requiereDobleCapa = sepLibreCm < sepMinNorma;

  // Diseño por corte (Cap. 11 E.060, phi = 0.85)
  const phiCorte = 0.85;
  const vuKg = vuTon * 1000;
  // Vc = 0.53 * sqrt(f'c) * b * d (Art. 11.3.1.1)
  const vcKg = 0.53 * Math.sqrt(fc) * b * d;
  const phiVcTon = (phiCorte * vcKg) / 1000;
  const vsReqKg = Math.max(0, vuKg / phiCorte - vcKg);
  const vsMaxKg = 2.1 * Math.sqrt(fc) * b * d; // Límite absoluto Art. 11.5.7.9
  const fallaCorte = vsReqKg > vsMaxKg;

  const av = 2 * varEst.areaCm2; // 2 ramas
  const sMaxCorte = vsReqKg <= 1.1 * Math.sqrt(fc) * b * d ? Math.min(d / 2, 60) : Math.min(d / 4, 30);

  let sCalc = sMaxCorte;
  if (vsReqKg > 0) {
    sCalc = Math.min(sMaxCorte, (av * fy * d) / vsReqKg);
  }
  const sCentral = Math.max(7.5, Math.floor(sCalc / 2.5) * 2.5);

  // Zona de confinamiento sísmico (2h desde la cara del apoyo, Art. 21.4.4 / 21.5.3 E.060)
  const longConfM = (2 * h) / 100;
  const sConfRaw = Math.min(d / 4, 8 * varLong.diamCm, 24 * varEst.diamCm, 30, sCentral);
  const sConf = Math.max(5, Math.floor(sConfRaw / 2.5) * 2.5);

  return {
    d,
    beta1,
    asReq,
    asMin,
    asMax,
    asDiseno,
    asColocado,
    nVarInf,
    sepLibreCm,
    requiereDobleCapa,
    excedeAsMax,
    fallaSeccion,
    phiVcTon,
    vsReqTon: vsReqKg / 1000,
    fallaCorte,
    sConf,
    sCentral,
    longConfM,
    varLong,
    varEst,
    luzM,
  };
}

// --- CÁLCULO E.060: COLUMNA RECTANGULAR ---
function calcularColumnaE060(p) {
  const b = Number(p.b); // cm
  const h = Number(p.h); // cm
  const r = Number(p.r); // cm
  const fc = Number(p.fc);
  const fy = Number(p.fy);
  const puTon = Number(p.pu); // ton
  const nVarTotal = Math.max(4, Math.floor(Number(p.nVarTotal) / 2) * 2);

  const varLong = VARILLAS.find((v) => v.id === p.varLong) || VARILLAS[2];
  const varEst = ESTRIBOS.find((v) => v.id === p.varEst) || ESTRIBOS[0];

  if (b < 25 || h < 25 || fc <= 0 || fy <= 0) {
    return { error: "En columnas sísmicas E.060 la dimensión mínima recomendada es 25 cm." };
  }

  const ag = b * h; // cm2
  const ast = nVarTotal * varLong.areaCm2; // cm2
  const cuantia = (ast / ag) * 100; // %

  // Cuantía normativa Art. 10.9.1 E.060: 1% <= rho_g <= 6%
  const cumpleCuantia = cuantia >= 1.0 && cuantia <= 6.0;

  // Resistencia axial máxima con estribos (Art. 10.3.6.2 E.060: phi = 0.70, factor 0.80)
  const phiCol = 0.7;
  const pnMaxKg = 0.8 * (0.85 * fc * (ag - ast) + fy * ast);
  const phiPnMaxTon = (phiCol * pnMaxKg) / 1000;
  const cumpleAxial = puTon <= phiPnMaxTon;

  // Confinamiento en nudos Lo (Art. 21.6.4 E.060)
  const loCm = Math.max(h, b, 45);
  const soRaw = Math.min(Math.min(b, h) / 4, 6 * varLong.diamCm, 10);
  const so = Math.max(5, Math.floor(soRaw * 2) / 2);
  const sCentralRaw = Math.min(16 * varLong.diamCm, 48 * varEst.diamCm, Math.min(b, h), 30);
  const sCentral = Math.max(10, Math.floor(sCentralRaw / 2.5) * 2.5);

  return {
    ag,
    ast,
    cuantia,
    cumpleCuantia,
    phiPnMaxTon,
    cumpleAxial,
    nVarTotal,
    loCm,
    so,
    sCentral,
    varLong,
    varEst,
  };
}

// --- CÁLCULO E.060: ZAPATA AISLADA ---
function calcularZapataE060(p) {
  const bZap = Number(p.bZap); // m
  const lZap = Number(p.lZap); // m
  const hzCm = Number(p.hzCm); // cm
  const bColCm = Number(p.bColCm); // cm
  const hColCm = Number(p.hColCm); // cm
  const pServTon = Number(p.pServ); // ton
  const puTon = Number(p.pu); // ton
  const qAdm = Number(p.qAdm); // kg/cm2
  const fc = Number(p.fc);
  const fy = Number(p.fy);
  const rCm = 7.5; // Recubrimiento mínimo contra terreno (Art. 7.7.1 E.060)

  const varZap = VARILLAS.find((v) => v.id === p.varZap) || VARILLAS[2];

  if (bZap <= 0.5 || lZap <= 0.5 || hzCm < 30 || qAdm <= 0) {
    return { error: "Verifica dimensiones de zapata (hz >= 30 cm) y capacidad portante." };
  }

  const areaZapM2 = bZap * lZap;
  // Presión de servicio sobre el terreno (kg/cm2)
  const sigmaServ = (pServTon * 1000) / (areaZapM2 * 10000);
  const cumplePresion = sigmaServ <= qAdm;

  // Reacción última neta del suelo qu (ton/m2)
  const quTonM2 = puTon / areaZapM2;

  // Peralte efectivo promedio d (cm)
  const dCm = hzCm - rCm - varZap.diamCm;
  const dM = dCm / 100;

  // Vuelos libres (m)
  const vueloX = (lZap - hColCm / 100) / 2;
  const vueloY = (bZap - bColCm / 100) / 2;
  const vueloMax = Math.max(vueloX, vueloY);

  // 1. Verificación por Punzonamiento a d/2 de la cara de columna (Art. 11.12.2 E.060)
  const c1 = hColCm + dCm; // cm
  const c2 = bColCm + dCm; // cm
  const boCm = 2 * (c1 + c2);
  const areaPunzonM2 = (c1 / 100) * (c2 / 100);
  const vuPunzTon = Math.max(0, puTon - quTonM2 * areaPunzonM2);
  const phiCorte = 0.85;
  const vcPunzKg = 1.06 * Math.sqrt(fc) * boCm * dCm;
  const phiVcPunzTon = (phiCorte * vcPunzKg) / 1000;
  const cumplePunzon = vuPunzTon <= phiVcPunzTon;

  // 2. Verificación por Corte por Flexión a distancia d (unidireccional)
  const longCorteM = Math.max(0, vueloMax - dM);
  const vuFlexTon = quTonM2 * bZap * longCorteM;
  const vcFlexKg = 0.53 * Math.sqrt(fc) * (bZap * 100) * dCm;
  const phiVcFlexTon = (phiCorte * vcFlexKg) / 1000;
  const cumpleCorteFlex = vuFlexTon <= phiVcFlexTon;

  // 3. Diseño por Flexión en la cara de la columna (por metro de ancho)
  const muTonM = (quTonM2 * vueloMax * vueloMax) / 2;
  const muKgCm = muTonM * 100000;
  const phiFlex = 0.9;
  const rn = muKgCm / (phiFlex * 100 * dCm * dCm);
  const term = Math.max(0.01, 1 - (2 * rn) / (0.85 * fc));
  const rhoReq = ((0.85 * fc) / fy) * (1 - Math.sqrt(term));
  const asReq = rhoReq * 100 * dCm;
  // Acero mínimo por temperatura en losas/zapatas (Art. 7.12.2 E.060: 0.0018 * b * h)
  const asMin = 0.0018 * 100 * hzCm;
  const asDiseno = Math.max(asReq, asMin);

  const sepRaw = (varZap.areaCm2 * 100) / asDiseno;
  const sepCm = Math.max(10, Math.min(30, Math.floor(sepRaw / 2.5) * 2.5));
  const asColocado = (varZap.areaCm2 * 100) / sepCm;

  return {
    sigmaServ,
    qAdm,
    cumplePresion,
    dCm,
    vuPunzTon,
    phiVcPunzTon,
    cumplePunzon,
    vuFlexTon,
    phiVcFlexTon,
    cumpleCorteFlex,
    muTonM,
    asDiseno,
    asColocado,
    sepCm,
    varZap,
    rCm,
  };
}

export default function Concreto() {
  const [modulo, setModulo] = useState("viga");
  const svgRef = useRef(null);

  const [vigaParams, setVigaParams] = useState({
    b: 30,
    h: 55,
    r: 4,
    fc: 210,
    fy: 4200,
    mu: 14.5,
    vu: 11.2,
    luz: 5.5,
    varLong: "5/8",
    varEst: "3/8",
  });

  const [colParams, setColParams] = useState({
    b: 40,
    h: 40,
    r: 4,
    fc: 280,
    fy: 4200,
    pu: 95,
    nVarTotal: 8,
    varLong: "5/8",
    varEst: "3/8",
  });

  const [zapParams, setZapParams] = useState({
    bZap: 1.8,
    lZap: 1.8,
    hzCm: 45,
    bColCm: 40,
    hColCm: 40,
    pServ: 52,
    pu: 74,
    qAdm: 1.8,
    fc: 210,
    fy: 4200,
    varZap: "5/8",
  });

  const resViga = useMemo(() => calcularVigaE060(vigaParams), [vigaParams]);
  const resCol = useMemo(() => calcularColumnaE060(colParams), [colParams]);
  const resZap = useMemo(() => calcularZapataE060(zapParams), [zapParams]);

  // --- EXPORTAR SVG ---
  const exportarSVG = () => {
    if (!svgRef.current) return;
    const svgString = new XMLSerializer().serializeToString(svgRef.current);
    const blob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `plano_e060_${modulo}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // --- EXPORTAR EXCEL (.xlsx) ---
  const exportarExcel = () => {
    let rows = [];
    if (modulo === "viga" && !resViga.error) {
      rows = [
        ["MEMORIA DE CÁLCULO ESTRUCTURAL - NORMA E.060 (RNE PERÚ)", "", ""],
        ["ELEMENTO: VIGA RECTANGULAR DE CONCRETO ARMADO", "", ""],
        [],
        ["PARÁMETRO", "VALOR", "UNIDAD"],
        ["Ancho de sección (b)", vigaParams.b, "cm"],
        ["Peralte total (h)", vigaParams.h, "cm"],
        ["Peralte efectivo (d)", Number(resViga.d.toFixed(2)), "cm"],
        ["Recubrimiento libre (r)", vigaParams.r, "cm"],
        ["Resistencia concreto (f'c)", vigaParams.fc, "kg/cm²"],
        ["Fluencia acero (fy)", vigaParams.fy, "kg/cm²"],
        ["Momento último (Mu)", vigaParams.mu, "ton·m"],
        ["Cortante último (Vu)", vigaParams.vu, "ton"],
        ["Acero requerido (As,req)", Number(resViga.asReq.toFixed(2)), "cm²"],
        ["Acero mínimo E.060 (As,min)", Number(resViga.asMin.toFixed(2)), "cm²"],
        ["Acero máximo E.060 (0.75 Asb)", Number(resViga.asMax.toFixed(2)), "cm²"],
        ["Refuerzo longitudinal inferior", `${resViga.nVarInf} ${resViga.varLong.label}`, "-"],
        ["Acero colocado", Number(resViga.asColocado.toFixed(2)), "cm²"],
        ["Resistencia al corte concreto (ØVc)", Number(resViga.phiVcTon.toFixed(2)), "ton"],
        ["Estribos zona confinamiento (2h)", `${resViga.varEst.label} @ ${resViga.sConf} cm`, "-"],
        ["Estribos zona central", `${resViga.varEst.label} @ ${resViga.sCentral} cm`, "-"],
      ];
    } else if (modulo === "columna" && !resCol.error) {
      rows = [
        ["MEMORIA DE CÁLCULO ESTRUCTURAL - NORMA E.060 (RNE PERÚ)", "", ""],
        ["ELEMENTO: COLUMNA RECTANGULAR CONFINADA", "", ""],
        [],
        ["PARÁMETRO", "VALOR", "UNIDAD"],
        ["Sección transversal (b x h)", `${colParams.b} x ${colParams.h}`, "cm"],
        ["Área bruta (Ag)", resCol.ag, "cm²"],
        ["Concreto f'c / Acero fy", `${colParams.fc} / ${colParams.fy}`, "kg/cm²"],
        ["Carga axial última (Pu)", colParams.pu, "ton"],
        ["Resistencia axial máxima (ØPn,max)", Number(resCol.phiPnMaxTon.toFixed(2)), "ton"],
        ["Refuerzo longitudinal", `${resCol.nVarTotal} ${resCol.varLong.label}`, "-"],
        ["Área total de acero (Ast)", Number(resCol.ast.toFixed(2)), "cm²"],
        ["Cuantía longitudinal (ρg)", Number(resCol.cuantia.toFixed(2)), "%"],
        ["Longitud confinada nudo (Lo)", resCol.loCm, "cm"],
        ["Estribos en Lo / Zona central", `${resCol.varEst.label} @ ${resCol.so} / ${resCol.sCentral} cm`, "-"],
      ];
    } else if (modulo === "zapata" && !resZap.error) {
      rows = [
        ["MEMORIA DE CÁLCULO ESTRUCTURAL - NORMA E.060 (RNE PERÚ)", "", ""],
        ["ELEMENTO: ZAPATA AISLADA", "", ""],
        [],
        ["PARÁMETRO", "VALOR", "UNIDAD"],
        ["Dimensiones en planta (B x L)", `${zapParams.bZap} x ${zapParams.lZap}`, "m"],
        ["Peralte de zapata (hz)", zapParams.hzCm, "cm"],
        ["Peralte efectivo (d)", Number(resZap.dCm.toFixed(2)), "cm"],
        ["Esfuerzo actuante terreno (σ)", Number(resZap.sigmaServ.toFixed(2)), "kg/cm²"],
        ["Capacidad portante (q_adm)", zapParams.qAdm, "kg/cm²"],
        ["Cortante punzonamiento Vu / ØVc", `${resZap.vuPunzTon.toFixed(2)} / ${resZap.phiVcPunzTon.toFixed(2)}`, "ton"],
        ["Cortante flexión Vu / ØVc", `${resZap.vuFlexTon.toFixed(2)} / ${resZap.phiVcFlexTon.toFixed(2)}`, "ton"],
        ["Momento último (Mu)", Number(resZap.muTonM.toFixed(2)), "ton·m/m"],
        ["Parrilla inferior ambos sentidos", `${resZap.varZap.label} @ ${resZap.sepCm} cm`, "-"],
      ];
    }

    if (!rows.length) return;
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws["!cols"] = [{ wch: 40 }, { wch: 24 }, { wch: 14 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Diseño E.060");
    XLSX.writeFile(wb, `memoria_e060_${modulo}.xlsx`);
  };

  // --- EXPORTAR PDF ---
  const exportarPDF = () => {
    if (!svgRef.current) return;
    const svgString = new XMLSerializer().serializeToString(svgRef.current);
    const svgBlob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);

    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = 1400;
      canvas.height = 880;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);

      const imgData = canvas.toDataURL("image/png");
      const pdf = new jsPDF("p", "mm", "a4");

      pdf.setFontSize(15);
      pdf.text(`Memoria de Diseño Estructural E.060 — ${modulo.toUpperCase()}`, 14, 16);
      pdf.setFontSize(9.5);
      pdf.text("Reglamento Nacional de Edificaciones (RNE - Perú) | Concreto Armado", 14, 22);

      pdf.addImage(imgData, "PNG", 12, 27, 186, 117);

      let y = 152;
      pdf.setFontSize(11);
      pdf.text("Resumen Técnico de Verificación:", 14, y);
      y += 7;
      pdf.setFontSize(9.5);

      let lineas = [];
      if (modulo === "viga" && !resViga.error) {
        lineas = [
          `• Sección: b = ${vigaParams.b} cm, h = ${vigaParams.h} cm, d = ${resViga.d.toFixed(2)} cm, f'c = ${vigaParams.fc} kg/cm², fy = ${vigaParams.fy} kg/cm²`,
          `• Flexión (Mu = ${vigaParams.mu} ton·m): As,req = ${resViga.asReq.toFixed(2)} cm² | As,min = ${resViga.asMin.toFixed(2)} cm² | As,max = ${resViga.asMax.toFixed(2)} cm²`,
          `• Armado Inferior: ${resViga.nVarInf} ${resViga.varLong.label} (As colocado = ${resViga.asColocado.toFixed(2)} cm²)`,
          `• Corte (Vu = ${vigaParams.vu} ton, ØVc = ${resViga.phiVcTon.toFixed(2)} ton): Estribos ${resViga.varEst.label} @ ${resViga.sConf} cm (en 2h = ${resViga.longConfM.toFixed(2)} m) / @ ${resViga.sCentral} cm resto`,
        ];
      } else if (modulo === "columna" && !resCol.error) {
        lineas = [
          `• Sección: ${colParams.b} x ${colParams.h} cm (Ag = ${resCol.ag} cm²), f'c = ${colParams.fc} kg/cm², fy = ${colParams.fy} kg/cm²`,
          `• Carga Axial: Pu = ${colParams.pu} ton <= ØPn,max = ${resCol.phiPnMaxTon.toFixed(2)} ton (${resCol.cumpleAxial ? "CUMPLE" : "NO CUMPLE"})`,
          `• Refuerzo Longitudinal: ${resCol.nVarTotal} ${resCol.varLong.label} (Ast = ${resCol.ast.toFixed(2)} cm², ρg = ${resCol.cuantia.toFixed(2)}%)`,
          `• Confinamiento Sísmico: Estribos ${resCol.varEst.label} @ ${resCol.so} cm en Lo = ${resCol.loCm} cm, resto @ ${resCol.sCentral} cm`,
        ];
      } else if (modulo === "zapata" && !resZap.error) {
        lineas = [
          `• Geometría: ${zapParams.bZap} x ${zapParams.lZap} m, hz = ${zapParams.hzCm} cm (d = ${resZap.dCm.toFixed(1)} cm), Columna ${zapParams.bColCm}x${zapParams.hColCm} cm`,
          `• Esfuerzo Terreno: σ = ${resZap.sigmaServ.toFixed(2)} kg/cm² <= q_adm = ${zapParams.qAdm} kg/cm²`,
          `• Punzonamiento: Vu = ${resZap.vuPunzTon.toFixed(2)} ton <= ØVc = ${resZap.phiVcPunzTon.toFixed(2)} ton`,
          `• Armado Inferior Ortogonal: ${resZap.varZap.label} @ ${resZap.sepCm} cm en ambos sentidos (As = ${resZap.asColocado.toFixed(2)} cm²/m)`,
        ];
      }

      lineas.forEach((l) => {
        pdf.text(l, 14, y);
        y += 6.5;
      });

      pdf.save(`memoria_e060_${modulo}.pdf`);
    };
    img.src = url;
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 p-4 md:p-6 font-sans">
      <div className="max-w-7xl mx-auto">
        {/* Header */}
        <header className="bg-white border border-slate-200 rounded-xl p-4 md:p-5 shadow-sm flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="bg-blue-700 text-white text-xs font-bold px-2.5 py-0.5 rounded">
                RNE E.060
              </span>
              <h1 className="text-xl md:text-2xl font-bold text-slate-900">
                Diseño Estructural de Concreto Armado
              </h1>
            </div>
            <p className="text-sm text-slate-500 mt-1">
              Cálculo normativo, despiece dinámico en SVG y exportación a PDF, Excel y SVG
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              onClick={exportarSVG}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-semibold bg-sky-600 hover:bg-sky-700 text-white transition cursor-pointer"
            >
              <Download size={16} /> SVG
            </button>
            <button
              onClick={exportarExcel}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-semibold bg-emerald-600 hover:bg-emerald-700 text-white transition cursor-pointer"
            >
              <FileSpreadsheet size={16} /> Excel (.xlsx)
            </button>
            <button
              onClick={exportarPDF}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-semibold bg-rose-600 hover:bg-rose-700 text-white transition cursor-pointer"
            >
              <FileText size={16} /> PDF
            </button>
          </div>
        </header>

        {/* Selector de Elemento Estructural */}
        <div className="flex gap-2 mt-4">
          {[
            { id: "viga", label: "Viga Rectangular", icon: Layers },
            { id: "columna", label: "Columna Confinada", icon: Columns },
            { id: "zapata", label: "Zapata Aislada", icon: Box },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = modulo === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setModulo(tab.id)}
                className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold border transition cursor-pointer ${
                  active
                    ? "bg-slate-900 text-white border-slate-900 shadow-sm"
                    : "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
                }`}
              >
                <Icon size={16} />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Contenido Principal */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 mt-4">
          {/* Panel de Inputs (4 cols) */}
          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
            {modulo === "viga" && (
              <PanelViga params={vigaParams} setParams={setVigaParams} />
            )}
            {modulo === "columna" && (
              <PanelColumna params={colParams} setParams={setColParams} />
            )}
            {modulo === "zapata" && (
              <PanelZapata params={zapParams} setParams={setZapParams} />
            )}
          </div>

          {/* Plano SVG + Resultados (8 cols) */}
          <div className="lg:col-span-8 flex flex-col gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
              {modulo === "viga" && (
                <SvgViga svgRef={svgRef} params={vigaParams} res={resViga} />
              )}
              {modulo === "columna" && (
                <SvgColumna svgRef={svgRef} params={colParams} res={resCol} />
              )}
              {modulo === "zapata" && (
                <SvgZapata svgRef={svgRef} params={zapParams} res={resZap} />
              )}
            </div>

            {modulo === "viga" && !resViga.error && <ResultadosViga res={resViga} />}
            {modulo === "columna" && !resCol.error && <ResultadosColumna res={resCol} />}
            {modulo === "zapata" && !resZap.error && <ResultadosZapata res={resZap} />}
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// PANELES DE ENTRADA
// ============================================================================
function PanelViga({ params, setParams }) {
  const onChange = (e) => {
    const { name, value } = e.target;
    setParams((p) => ({ ...p, [name]: isNaN(Number(value)) ? value : Number(value) }));
  };

  return (
    <div className="space-y-4">
      <h2 className="font-bold text-base border-b pb-2 text-slate-800">1. Geometría y Materiales</h2>
      <div className="grid grid-cols-2 gap-3">
        <Input label="Ancho b (cm)" name="b" value={params.b} onChange={onChange} />
        <Input label="Peralte h (cm)" name="h" value={params.h} onChange={onChange} />
        <Input label="Recubr. r (cm)" name="r" value={params.r} step="0.5" onChange={onChange} />
        <Input label="Luz libre (m)" name="luz" value={params.luz} step="0.1" onChange={onChange} />
        <Input label="f'c (kg/cm²)" name="fc" value={params.fc} step="10" onChange={onChange} />
        <Input label="fy (kg/cm²)" name="fy" value={params.fy} step="100" onChange={onChange} />
      </div>

      <h2 className="font-bold text-base border-b pb-2 pt-2 text-slate-800">2. Solicitaciones Últimas</h2>
      <div className="grid grid-cols-2 gap-3">
        <Input label="Momento Mu (ton·m)" name="mu" value={params.mu} step="0.5" onChange={onChange} />
        <Input label="Cortante Vu (ton)" name="vu" value={params.vu} step="0.5" onChange={onChange} />
      </div>

      <h2 className="font-bold text-base border-b pb-2 pt-2 text-slate-800">3. Diámetros de Acero</h2>
      <div className="grid grid-cols-2 gap-3">
        <Select label="Varilla Longitudinal" name="varLong" value={params.varLong} onChange={onChange} options={VARILLAS} />
        <Select label="Estribo" name="varEst" value={params.varEst} onChange={onChange} options={ESTRIBOS} />
      </div>
    </div>
  );
}

function PanelColumna({ params, setParams }) {
  const onChange = (e) => {
    const { name, value } = e.target;
    setParams((p) => ({ ...p, [name]: isNaN(Number(value)) ? value : Number(value) }));
  };

  return (
    <div className="space-y-4">
      <h2 className="font-bold text-base border-b pb-2 text-slate-800">1. Sección de Columna</h2>
      <div className="grid grid-cols-2 gap-3">
        <Input label="Ancho b (cm)" name="b" value={params.b} step="5" onChange={onChange} />
        <Input label="Peralte h (cm)" name="h" value={params.h} step="5" onChange={onChange} />
        <Input label="Recubr. r (cm)" name="r" value={params.r} step="0.5" onChange={onChange} />
        <Input label="Carga Pu (ton)" name="pu" value={params.pu} step="5" onChange={onChange} />
        <Input label="f'c (kg/cm²)" name="fc" value={params.fc} step="10" onChange={onChange} />
        <Input label="fy (kg/cm²)" name="fy" value={params.fy} step="100" onChange={onChange} />
      </div>

      <h2 className="font-bold text-base border-b pb-2 pt-2 text-slate-800">2. Armado Longitudinal y Estribos</h2>
      <div className="grid grid-cols-2 gap-3">
        <Input label="N° Varillas (par)" name="nVarTotal" value={params.nVarTotal} step="2" onChange={onChange} />
        <Select label="Varilla Longitudinal" name="varLong" value={params.varLong} onChange={onChange} options={VARILLAS} />
        <Select label="Estribo Confinam." name="varEst" value={params.varEst} onChange={onChange} options={ESTRIBOS} />
      </div>
    </div>
  );
}

function PanelZapata({ params, setParams }) {
  const onChange = (e) => {
    const { name, value } = e.target;
    setParams((p) => ({ ...p, [name]: isNaN(Number(value)) ? value : Number(value) }));
  };

  return (
    <div className="space-y-4">
      <h2 className="font-bold text-base border-b pb-2 text-slate-800">1. Geometría de Zapata y Columna</h2>
      <div className="grid grid-cols-2 gap-3">
        <Input label="Ancho Zapata B (m)" name="bZap" value={params.bZap} step="0.1" onChange={onChange} />
        <Input label="Largo Zapata L (m)" name="lZap" value={params.lZap} step="0.1" onChange={onChange} />
        <Input label="Peralte hz (cm)" name="hzCm" value={params.hzCm} step="5" onChange={onChange} />
        <Input label="q_adm suelo (kg/cm²)" name="qAdm" value={params.qAdm} step="0.1" onChange={onChange} />
        <Input label="Columna b (cm)" name="bColCm" value={params.bColCm} step="5" onChange={onChange} />
        <Input label="Columna h (cm)" name="hColCm" value={params.hColCm} step="5" onChange={onChange} />
      </div>

      <h2 className="font-bold text-base border-b pb-2 pt-2 text-slate-800">2. Cargas y Materiales</h2>
      <div className="grid grid-cols-2 gap-3">
        <Input label="P Servicio (ton)" name="pServ" value={params.pServ} step="2" onChange={onChange} />
        <Input label="P Última Pu (ton)" name="pu" value={params.pu} step="2" onChange={onChange} />
        <Input label="f'c (kg/cm²)" name="fc" value={params.fc} step="10" onChange={onChange} />
        <Input label="fy (kg/cm²)" name="fy" value={params.fy} step="100" onChange={onChange} />
        <Select label="Varilla Parrilla" name="varZap" value={params.varZap} onChange={onChange} options={VARILLAS} />
      </div>
    </div>
  );
}

// ============================================================================
// PLANOS SVG DINÁMICOS
// ============================================================================
function SvgViga({ svgRef, params, res }) {
  const b = Math.max(15, Number(params.b) || 30);
  const h = Math.max(20, Number(params.h) || 55);
  const r = Math.max(2, Number(params.r) || 4);

  const viewW = 780;
  const viewH = 440;
  const esc = Math.min(240 / b, 280 / h);
  const wPx = b * esc;
  const hPx = h * esc;
  const x0 = 130;
  const y0 = (viewH - hPx) / 2;

  const rPx = r * esc;
  const nInf = res.error ? 3 : res.nVarInf;
  const varRad = Math.max(4.5, ((res.varLong?.diamCm || 1.59) * esc) / 2);

  // Posiciones varillas inferiores
  const xStart = x0 + rPx + varRad + 3;
  const xEnd = x0 + wPx - rPx - varRad - 3;
  const yInf = y0 + hPx - rPx - varRad - 3;
  const ySup = y0 + rPx + varRad + 3;

  const barrasInf = Array.from({ length: nInf }, (_, i) => {
    const t = nInf === 1 ? 0.5 : i / (nInf - 1);
    return xStart + t * (xEnd - xStart);
  });

  return (
    <svg ref={svgRef} viewBox={`0 0 ${viewW} ${viewH}`} className="w-full h-auto bg-white rounded-lg border border-slate-200">
      <text x="20" y="26" fontSize="14" fontWeight="bold" fill="#0f172a">
        SECCIÓN TRANSVERSAL DE VIGA — NORMA E.060
      </text>
      <text x="20" y="44" fontSize="11" fill="#475569">
        f'c = {params.fc} kg/cm² | fy = {params.fy} kg/cm² | r = {params.r} cm | d = {res.error ? "-" : res.d.toFixed(1)} cm
      </text>

      {/* Concreto */}
      <rect x={x0} y={y0} width={wPx} height={hPx} fill="#e2e8f0" stroke="#1e293b" strokeWidth="2.5" />

      {/* Estribo cerrado */}
      <rect
        x={x0 + rPx}
        y={y0 + rPx}
        width={wPx - 2 * rPx}
        height={hPx - 2 * rPx}
        rx="8"
        fill="none"
        stroke="#0284c7"
        strokeWidth="2.5"
      />
      {/* Gancho sísmico a 135° */}
      <line x1={x0 + rPx + 4} y1={y0 + rPx + 4} x2={x0 + rPx + 18} y2={y0 + rPx + 18} stroke="#0284c7" strokeWidth="2.5" />

      {/* Varillas superiores constructivas (2) */}
      <circle cx={xStart} cy={ySup} r={varRad * 0.85} fill="#dc2626" />
      <circle cx={xEnd} cy={ySup} r={varRad * 0.85} fill="#dc2626" />

      {/* Varillas inferiores calculadas */}
      {barrasInf.map((bx, idx) => (
        <circle key={idx} cx={bx} cy={yInf} r={varRad} fill="#dc2626" />
      ))}

      {/* Cotas b y h */}
      <line x1={x0} y1={y0 + hPx + 20} x2={x0 + wPx} y2={y0 + hPx + 20} stroke="#334155" strokeWidth="1.2" />
      <text x={x0 + wPx / 2} y={y0 + hPx + 35} textAnchor="middle" fontSize="12" fontWeight="bold" fill="#0f172a">
        b = {b} cm
      </text>

      <line x1={x0 - 20} y1={y0} x2={x0 - 20} y2={y0 + hPx} stroke="#334155" strokeWidth="1.2" />
      <text x={x0 - 28} y={y0 + hPx / 2} textAnchor="end" fontSize="12" fontWeight="bold" fill="#0f172a">
        h = {h} cm
      </text>

      {/* Esquema lateral de confinamiento de estribos */}
      {!res.error && (
        <g transform="translate(390, 85)">
          <rect x="0" y="0" width="350" height="270" rx="8" fill="#f8fafc" stroke="#cbd5e1" />
          <text x="16" y="26" fontSize="12" fontWeight="bold" fill="#0f172a">
            DISTRIBUCIÓN DE ESTRIBOS (E.060 Cap. 21)
          </text>
          <rect x="20" y="65" width="310" height="75" fill="#e2e8f0" stroke="#1e293b" strokeWidth="2" />
          {/* Zona confinada izq */}
          <rect x="20" y="65" width="75" height="75" fill="#bae6fd" fillOpacity="0.6" />
          {/* Zona confinada der */}
          <rect x="255" y="65" width="75" height="75" fill="#bae6fd" fillOpacity="0.6" />

          {/* Líneas de estribos */}
          {[28, 38, 48, 58, 68, 78, 88, 115, 145, 175, 205, 235, 262, 272, 282, 292, 302, 312, 322].map((sx, i) => (
            <line key={i} x1={sx} y1="68" x2={sx} y2="137" stroke="#0284c7" strokeWidth="1.8" />
          ))}

          <text x="57" y="160" textAnchor="middle" fontSize="10" fontWeight="bold" fill="#0369a1">
            2h = {res.longConfM.toFixed(2)} m
          </text>
          <text x="175" y="160" textAnchor="middle" fontSize="10" fill="#334155">
            Zona Central
          </text>
          <text x="292" y="160" textAnchor="middle" fontSize="10" fontWeight="bold" fill="#0369a1">
            2h = {res.longConfM.toFixed(2)} m
          </text>

          <text x="16" y="195" fontSize="11" fontWeight="bold" fill="#dc2626">
            • Acero Inferior: {res.nVarInf} {res.varLong.label} (As = {res.asColocado.toFixed(2)} cm²)
          </text>
          <text x="16" y="216" fontSize="11" fontWeight="bold" fill="#0284c7">
            • Estribos: {res.varEst.label} @ {res.sConf} cm (en 2h), resto @ {res.sCentral} cm
          </text>
          <text x="16" y="237" fontSize="11" fill="#475569">
            • Cortante resistente concreto ØVc = {res.phiVcTon.toFixed(2)} ton
          </text>
        </g>
      )}
    </svg>
  );
}

function SvgColumna({ svgRef, params, res }) {
  const b = Math.max(25, Number(params.b) || 40);
  const h = Math.max(25, Number(params.h) || 40);
  const r = Math.max(2, Number(params.r) || 4);

  const viewW = 780;
  const viewH = 440;
  const esc = Math.min(260 / b, 260 / h);
  const wPx = b * esc;
  const hPx = h * esc;
  const x0 = 130;
  const y0 = (viewH - hPx) / 2;
  const rPx = r * esc;

  // Distribuir varillas en el perímetro
  const nTotal = res.error ? 8 : res.nVarTotal;
  const barras = [];
  const xMin = x0 + rPx + 8;
  const xMax = x0 + wPx - rPx - 8;
  const yMin = y0 + rPx + 8;
  const yMax = y0 + hPx - rPx - 8;

  // 4 esquinas
  barras.push([xMin, yMin], [xMax, yMin], [xMax, yMax], [xMin, yMax]);
  const restantes = Math.max(0, nTotal - 4);
  const porPar = Math.floor(restantes / 2);
  const enHoriz = Math.ceil(porPar / 2);
  const enVert = porPar - enHoriz;

  for (let i = 1; i <= enHoriz; i++) {
    const t = i / (enHoriz + 1);
    const bx = xMin + t * (xMax - xMin);
    barras.push([bx, yMin], [bx, yMax]);
  }
  for (let i = 1; i <= enVert; i++) {
    const t = i / (enVert + 1);
    const by = yMin + t * (yMax - yMin);
    barras.push([xMin, by], [xMax, by]);
  }

  return (
    <svg ref={svgRef} viewBox={`0 0 ${viewW} ${viewH}`} className="w-full h-auto bg-white rounded-lg border border-slate-200">
      <text x="20" y="26" fontSize="14" fontWeight="bold" fill="#0f172a">
        SECCIÓN DE COLUMNA CONFINADA — NORMA E.060
      </text>
      <text x="20" y="44" fontSize="11" fill="#475569">
        Sección {b} x {h} cm | f'c = {params.fc} kg/cm² | fy = {params.fy} kg/cm² | Pu = {params.pu} ton
      </text>

      <rect x={x0} y={y0} width={wPx} height={hPx} fill="#e2e8f0" stroke="#1e293b" strokeWidth="2.5" />
      <rect
        x={x0 + rPx}
        y={y0 + rPx}
        width={wPx - 2 * rPx}
        height={hPx - 2 * rPx}
        rx="8"
        fill="none"
        stroke="#0284c7"
        strokeWidth="2.5"
      />

      {barras.map(([bx, by], i) => (
        <circle key={i} cx={bx} cy={by} r="6" fill="#dc2626" />
      ))}

      <text x={x0 + wPx / 2} y={y0 + hPx + 26} textAnchor="middle" fontSize="12" fontWeight="bold" fill="#0f172a">
        b = {b} cm
      </text>
      <text x={x0 - 18} y={y0 + hPx / 2} textAnchor="end" fontSize="12" fontWeight="bold" fill="#0f172a">
        h = {h} cm
      </text>

      {!res.error && (
        <g transform="translate(420, 95)">
          <rect x="0" y="0" width="320" height="230" rx="8" fill="#f8fafc" stroke="#cbd5e1" />
          <text x="16" y="28" fontSize="12" fontWeight="bold" fill="#0f172a">
            RESUMEN DE ARMADO E.060
          </text>
          <text x="16" y="58" fontSize="11" fontWeight="bold" fill="#dc2626">
            • Refuerzo: {res.nVarTotal} {res.varLong.label} (Ast = {res.ast.toFixed(2)} cm²)
          </text>
          <text x="16" y="82" fontSize="11" fill="#0f172a">
            • Cuantía ρg = {res.cuantia.toFixed(2)}% (Norma: 1.0% - 6.0%)
          </text>
          <text x="16" y="106" fontSize="11" fill="#0f172a">
            • Capacidad ØPn,max = {res.phiPnMaxTon.toFixed(1)} ton
          </text>
          <text x="16" y="136" fontSize="11" fontWeight="bold" fill="#0284c7">
            • Estribos {res.varEst.label} @ {res.so} cm en Lo = {res.loCm} cm
          </text>
          <text x="16" y="158" fontSize="11" fill="#475569">
            • Zona central: @ {res.sCentral} cm
          </text>
        </g>
      )}
    </svg>
  );
}

function SvgZapata({ svgRef, params, res }) {
  const bZap = Math.max(0.6, Number(params.bZap) || 1.8);
  const hz = Math.max(0.3, (Number(params.hzCm) || 45) / 100);
  const bCol = Math.max(0.25, (Number(params.bColCm) || 40) / 100);

  const viewW = 780;
  const viewH = 440;
  const esc = Math.min(460 / bZap, 130 / hz);
  const wZapPx = bZap * esc;
  const hZapPx = hz * esc;
  const wColPx = bCol * esc;
  const hColPx = 95;

  const cx = viewW / 2;
  const yBaseZap = 330;
  const yTopZap = yBaseZap - hZapPx;
  const yTopCol = yTopZap - hColPx;

  const nBarras = 9;
  const barrasX = Array.from({ length: nBarras }, (_, i) => {
    const xStart = cx - wZapPx / 2 + 16;
    const xEnd = cx + wZapPx / 2 - 16;
    return xStart + (i / (nBarras - 1)) * (xEnd - xStart);
  });

  return (
    <svg ref={svgRef} viewBox={`0 0 ${viewW} ${viewH}`} className="w-full h-auto bg-white rounded-lg border border-slate-200">
      <text x="20" y="26" fontSize="14" fontWeight="bold" fill="#0f172a">
        ELEVACIÓN DE ZAPATA AISLADA — NORMA E.060
      </text>
      <text x="20" y="44" fontSize="11" fill="#475569">
        Planta {params.bZap} x {params.lZap} m | hz = {params.hzCm} cm | r = 7.5 cm | q_adm = {params.qAdm} kg/cm²
      </text>

      {/* Terreno */}
      <line x1={cx - wZapPx / 2 - 40} y1={yBaseZap} x2={cx + wZapPx / 2 + 40} y2={yBaseZap} stroke="#78350f" strokeWidth="2" strokeDasharray="6 4" />

      {/* Zapata y Columna */}
      <rect x={cx - wZapPx / 2} y={yTopZap} width={wZapPx} height={hZapPx} fill="#e2e8f0" stroke="#1e293b" strokeWidth="2.5" />
      <rect x={cx - wColPx / 2} y={yTopCol} width={wColPx} height={hColPx} fill="#cbd5e1" stroke="#1e293b" strokeWidth="2.5" />

      {/* Parrilla inferior */}
      <line
        x1={cx - wZapPx / 2 + 12}
        y1={yBaseZap - 14}
        x2={cx + wZapPx / 2 - 12}
        y2={yBaseZap - 14}
        stroke="#dc2626"
        strokeWidth="3"
      />
      {barrasX.map((bx, i) => (
        <circle key={i} cx={bx} cy={yBaseZap - 19} r="3.5" fill="#1d4ed8" />
      ))}

      {/* Dowels columna */}
      <line x1={cx - wColPx / 2 + 10} y1={yTopCol} x2={cx - wColPx / 2 + 10} y2={yBaseZap - 16} stroke="#dc2626" strokeWidth="2.5" />
      <line x1={cx + wColPx / 2 - 10} y1={yTopCol} x2={cx + wColPx / 2 - 10} y2={yBaseZap - 16} stroke="#dc2626" strokeWidth="2.5" />

      {/* Cotas */}
      <text x={cx} y={yBaseZap + 26} textAnchor="middle" fontSize="12" fontWeight="bold" fill="#0f172a">
        B = {params.bZap} m (L = {params.lZap} m)
      </text>
      <text x={cx + wZapPx / 2 + 14} y={(yTopZap + yBaseZap) / 2 + 4} fontSize="12" fontWeight="bold" fill="#0f172a">
        hz = {params.hzCm} cm
      </text>

      {!res.error && (
        <text x={cx} y={yBaseZap + 52} textAnchor="middle" fontSize="12" fontWeight="bold" fill="#dc2626">
          Parrilla Inferior Ambos Sentidos: {res.varZap.label} @ {res.sepCm} cm (r = 7.5 cm)
        </text>
      )}
    </svg>
  );
}

// ============================================================================
// TARJETAS DE RESULTADOS
// ============================================================================
function ResultadosViga({ res }) {
  const ok = !res.fallaSeccion && !res.excedeAsMax && !res.fallaCorte;
  return (
    <div className="space-y-3">
      <StatusBanner
        ok={ok}
        msgOk={`Diseño conforme E.060: As colocado (${res.asColocado.toFixed(2)} cm²) >= As req (${res.asReq.toFixed(2)} cm²) y cumple corte.`}
        msgErr="Advertencia normativa E.060: Revisa cuantía máxima (0.75 Asb) o resistencia última al corte."
      />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Metric label="Acero Inferior" value={`${res.nVarInf} ${res.varLong.label}`} sub={`As = ${res.asColocado.toFixed(2)} cm²`} />
        <Metric label="As mín / As máx" value={`${res.asMin.toFixed(2)} / ${res.asMax.toFixed(2)}`} sub="cm² (Art. 10.5 / 10.3)" />
        <Metric label="Estribos Conf. (2h)" value={`${res.varEst.label} @ ${res.sConf} cm`} sub={`En L = ${res.longConfM.toFixed(2)} m`} />
        <Metric label="Estribos Central" value={`${res.varEst.label} @ ${res.sCentral} cm`} sub={`ØVc = ${res.phiVcTon.toFixed(2)} ton`} />
      </div>
    </div>
  );
}

function ResultadosColumna({ res }) {
  const ok = res.cumpleCuantia && res.cumpleAxial;
  return (
    <div className="space-y-3">
      <StatusBanner
        ok={ok}
        msgOk={`Columna conforme E.060: ρg = ${res.cuantia.toFixed(2)}% (1%-6%) y Pu <= ØPn,max (${res.phiPnMaxTon.toFixed(1)} ton).`}
        msgErr="Advertencia E.060: Verifica que la cuantía esté entre 1% y 6% y que Pu <= ØPn,max."
      />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Metric label="Acero Longitudinal" value={`${res.nVarTotal} ${res.varLong.label}`} sub={`Ast = ${res.ast.toFixed(2)} cm²`} />
        <Metric label="Cuantía (ρg)" value={`${res.cuantia.toFixed(2)} %`} sub="Rango E.060: 1% - 6%" />
        <Metric label="Carga Máx ØPn,max" value={`${res.phiPnMaxTon.toFixed(1)} ton`} sub="Art. 10.3.6.2 E.060" />
        <Metric label="Estribos Lo / Central" value={`@${res.so} / @${res.sCentral} cm`} sub={`Lo = ${res.loCm} cm`} />
      </div>
    </div>
  );
}

function ResultadosZapata({ res }) {
  const ok = res.cumplePresion && res.cumplePunzon && res.cumpleCorteFlex;
  return (
    <div className="space-y-3">
      <StatusBanner
        ok={ok}
        msgOk="Zapata conforme E.060: Cumple presión admisible del suelo, punzonamiento (d/2) y corte por flexión (d)."
        msgErr="Advertencia E.060: Aumenta área en planta (q_adm) o peralte hz (punzonamiento/corte)."
      />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Metric label="Presión Terreno (σ)" value={`${res.sigmaServ.toFixed(2)} kg/cm²`} sub={`q_adm = ${res.qAdm} kg/cm²`} />
        <Metric label="Punzonamiento (Vu/ØVc)" value={`${res.vuPunzTon.toFixed(1)} / ${res.phiVcPunzTon.toFixed(1)}`} sub="ton (Art. 11.12.2)" />
        <Metric label="Corte Flexión (Vu/ØVc)" value={`${res.vuFlexTon.toFixed(1)} / ${res.phiVcFlexTon.toFixed(1)}`} sub="ton a distancia d" />
        <Metric label="Parrilla Inferior" value={`${res.varZap.label} @ ${res.sepCm} cm`} sub={`As = ${res.asColocado.toFixed(2)} cm²/m`} />
      </div>
    </div>
  );
}

function StatusBanner({ ok, msgOk, msgErr }) {
  return (
    <div
      className={`flex items-center gap-2.5 p-3 rounded-xl border text-sm font-semibold ${
        ok
          ? "bg-emerald-50 border-emerald-200 text-emerald-800"
          : "bg-rose-50 border-rose-200 text-rose-800"
      }`}
    >
      {ok ? <ShieldCheck size={18} /> : <AlertTriangle size={18} />}
      <span>{ok ? msgOk : msgErr}</span>
    </div>
  );
}

function Metric({ label, value, sub }) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-sm">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="text-base font-bold text-slate-900 mt-0.5">{value}</div>
      {sub && <div className="text-xs text-slate-500 mt-0.5">{sub}</div>}
    </div>
  );
}

function Input({ label, name, value, step = "1", onChange }) {
  return (
    <div>
      <label className="block text-xs font-semibold text-slate-700 mb-1">{label}</label>
      <input
        type="number"
        name={name}
        value={value}
        step={step}
        onChange={onChange}
        className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
      />
    </div>
  );
}

function Select({ label, name, value, onChange, options }) {
  return (
    <div>
      <label className="block text-xs font-semibold text-slate-700 mb-1">{label}</label>
      <select
        name={name}
        value={value}
        onChange={onChange}
        className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
      >
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.label} ({o.areaCm2} cm²)
          </option>
        ))}
      </select>
    </div>
  );
}