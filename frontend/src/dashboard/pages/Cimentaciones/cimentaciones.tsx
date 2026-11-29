import React, { useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { jsPDF } from "jspdf";
import {
  FileSpreadsheet,
  FileText,
  Download,
  ShieldCheck,
  AlertTriangle,
  Square,
  Columns,
} from "lucide-react";

const VARILLAS = [
  { id: "3/8", nombre: 'Ø 3/8"', diamCm: 0.953, areaCm2: 0.71 },
  { id: "1/2", nombre: 'Ø 1/2"', diamCm: 1.27, areaCm2: 1.29 },
  { id: "5/8", nombre: 'Ø 5/8"', diamCm: 1.588, areaCm2: 1.99 },
  { id: "3/4", nombre: 'Ø 3/4"', diamCm: 1.905, areaCm2: 2.84 },
];

// ============================================================================
// CÁLCULOS DE CIMENTACIONES (NORMA E.060)
// ============================================================================

function calcularZapataAislada(p) {
  const bZap = Number(p.bZap); // m (ancho)
  const lZap = Number(p.lZap); // m (largo)
  const hz = Number(p.hz); // cm
  const bCol = Number(p.bCol); // cm
  const hCol = Number(p.hCol); // cm
  const pServ = Number(p.pServ); // ton
  const pu = Number(p.pu); // ton
  const qAdm = Number(p.qAdm); // kg/cm2
  const fc = Number(p.fc); // kg/cm2
  const fy = Number(p.fy); // kg/cm2
  const r = Number(p.r); // cm (E.060 Art. 7.7.1: 7.5 cm contra terreno)
  const varilla = VARILLAS.find((v) => v.id === p.varilla) || VARILLAS[1];

  if (bZap <= 0.5 || lZap <= 0.5 || hz < 25 || qAdm <= 0 || fc < 175 || fy <= 0) {
    return { error: "Verifica dimensiones (B, L > 0.5 m, hz ≥ 25 cm), q_adm > 0 y f'c ≥ 175 kg/cm²." };
  }

  const areaCm2 = bZap * 100 * (lZap * 100);
  const d = hz - r - varilla.diamCm;
  if (d <= 8) return { error: "Peralte efectivo insuficiente para el recubrimiento indicado." };

  // Esfuerzo de servicio en el suelo (kg/cm2)
  const sigmaServ = (pServ * 1000) / areaCm2;
  const cumpleSuelo = sigmaServ <= qAdm;

  // Reacción neta última qu (kg/cm2)
  const qu = (pu * 1000) / areaCm2;

  // 1. Punzonamiento a d/2 (E.060 Art. 11.12.2)
  const c1 = bCol + d;
  const c2 = hCol + d;
  const bo = 2 * (c1 + c2);
  const vuPunzKg = qu * (areaCm2 - c1 * c2);
  const beta = Math.max(bCol, hCol) / Math.min(bCol, hCol);
  const vcPunz = Math.min(1.06 * Math.sqrt(fc) * bo * d, 0.53 * (1 + 2 / beta) * Math.sqrt(fc) * bo * d);
  const phiVcPunzKg = 0.85 * vcPunz;
  const cumplePunzon = vuPunzKg <= phiVcPunzKg;

  // 2. Corte unidireccional a distancia d (E.060 Art. 11.12.1)
  const volL = Math.max(0, (lZap * 100 - hCol) / 2 - d);
  const volB = Math.max(0, (bZap * 100 - bCol) / 2 - d);
  const vuCortKg = qu * Math.max(bZap * 100 * volL, lZap * 100 * volB);
  const anchoCorte = lZap >= bZap ? bZap * 100 : lZap * 100;
  const phiVcCortKg = 0.85 * 0.53 * Math.sqrt(fc) * anchoCorte * d;
  const cumpleCort = vuCortKg <= phiVcCortKg;

  // 3. Flexión por metro de ancho (100 cm)
  const volFlexCm = Math.max((lZap * 100 - hCol) / 2, (bZap * 100 - bCol) / 2);
  const muKgCm = (qu * 100 * volFlexCm * volFlexCm) / 2;
  const rn = muKgCm / (0.9 * 100 * d * d);
  const disc = Math.max(0.05, 1 - (2 * rn) / (0.85 * fc));
  const rhoReq = ((0.85 * fc) / fy) * (1 - Math.sqrt(disc));
  const asReq = rhoReq * 100 * d;
  const asMin = (fy >= 4200 ? 0.0018 : 0.002) * 100 * hz;
  const asDiseno = Math.max(asReq, asMin);

  const sRaw = (varilla.areaCm2 * 100) / asDiseno;
  const s = Math.max(10, Math.min(30, Math.floor(sRaw / 2.5) * 2.5));
  const asCol = (varilla.areaCm2 * 100) / s;

  return {
    tipo: "aislada",
    d,
    sigmaServ,
    qAdm,
    vuPunzTon: vuPunzKg / 1000,
    phiVcPunzTon: phiVcPunzKg / 1000,
    vuCortTon: vuCortKg / 1000,
    phiVcCortTon: phiVcCortKg / 1000,
    muTonM: muKgCm / 100000,
    asDiseno,
    asCol,
    s,
    varilla,
    cumpleSuelo,
    cumplePunzon,
    cumpleCort,
    cumple: cumpleSuelo && cumplePunzon && cumpleCort,
  };
}

function calcularZapataCombinada(p) {
  const bZap = Number(p.bZap); // m (ancho transversal)
  const lZap = Number(p.lZap); // m (largo longitudinal)
  const hz = Number(p.hz); // cm
  const distCol = Number(p.distCol); // m (distancia entre ejes de columnas)
  const p1Serv = Number(p.p1Serv); // ton (columna izquierda)
  const p2Serv = Number(p.p2Serv); // ton (columna derecha)
  const p1Ult = Number(p.p1Ult); // ton
  const p2Ult = Number(p.p2Ult); // ton
  const c1Col = Number(p.c1Col); // cm (dimensión longitudinal col 1)
  const c2Col = Number(p.c2Col); // cm (dimensión longitudinal col 2)
  const qAdm = Number(p.qAdm); // kg/cm2
  const fc = Number(p.fc); // kg/cm2
  const fy = Number(p.fy); // kg/cm2
  const r = Number(p.r); // cm
  const varLong = VARILLAS.find((v) => v.id === p.varLong) || VARILLAS[2];
  const varTrans = VARILLAS.find((v) => v.id === p.varTrans) || VARILLAS[1];

  if (bZap <= 0.4 || lZap <= 0.8 || hz < 25 || distCol <= 0 || qAdm <= 0 || fc < 175) {
    return { error: "Verifica dimensiones (L > 0.8 m, hz ≥ 25 cm), distancia entre columnas y q_adm > 0." };
  }

  const d = hz - r - varLong.diamCm;
  if (d <= 8) return { error: "Peralte efectivo insuficiente para el recubrimiento indicado." };

  // Ubicación de columnas respecto al borde izquierdo de la zapata (m)
  const xCol1 = Math.max(0.2, (lZap - distCol) / 2);
  const xCol2 = xCol1 + distCol;

  if (xCol2 >= lZap - 0.15) {
    return { error: "La distancia entre columnas excede el largo total L de la zapata." };
  }

  // Resultante de servicio y excentricidad respecto al centro de la zapata (lZap / 2)
  const rServ = p1Serv + p2Serv;
  const xResServ = (p1Serv * xCol1 + p2Serv * xCol2) / Math.max(0.01, rServ);
  const excServ = xResServ - lZap / 2;

  const areaM2 = bZap * lZap;
  const sModM3 = (bZap * lZap * lZap) / 6;

  // Esfuerzos en extremos izquierdo y derecho (ton/m2 -> kg/cm2)
  const qIzqTonM2 = rServ / areaM2 - (rServ * excServ) / sModM3;
  const qDerTonM2 = rServ / areaM2 + (rServ * excServ) / sModM3;

  const sigmaIzqKgCm2 = qIzqTonM2 / 10;
  const sigmaDerKgCm2 = qDerTonM2 / 10;
  const sigmaMax = Math.max(sigmaIzqKgCm2, sigmaDerKgKgCm2(sigmaDerKgCm2));
  const cumpleSuelo = sigmaMax <= qAdm && sigmaIzqKgCm2 >= 0 && sigmaDerKgCm2 >= 0;

  // Reacción lineal última promedio (ton/m)
  const rUlt = p1Ult + p2Ult;
  const wUltTonM = rUlt / lZap;

  // Momento flector máximo aproximado entre columnas (ton-m)
  const muMaxTonM = Math.max(
    Math.abs((wUltTonM * Math.pow(lZap / 2, 2)) / 2 - p1Ult * Math.max(0, lZap / 2 - xCol1)),
    (wUltTonM * Math.pow(distCol, 2)) / 8
  );

  // Cortante último máximo aproximado (ton)
  const vuMaxTon = Math.max(p1Ult, p2Ult) - wUltTonM * (d / 100);
  const phiVcCortTon = (0.85 * 0.53 * Math.sqrt(fc) * (bZap * 100) * d) / 1000;
  const cumpleCort = vuMaxTon <= phiVcCortTon;

  // Acero longitudinal total (cm2)
  const muKgCm = muMaxTonM * 100000;
  const rn = muKgCm / (0.9 * bZap * 100 * d * d);
  const disc = Math.max(0.05, 1 - (2 * rn) / (0.85 * fc));
  const rhoReq = ((0.85 * fc) / fy) * (1 - Math.sqrt(disc));
  const asLongReq = rhoReq * bZap * 100 * d;
  const asLongMin = (fy >= 4200 ? 0.0018 : 0.002) * bZap * 100 * hz;
  const asLongDiseno = Math.max(asLongReq, asLongMin);

  const nVarLong = Math.max(3, Math.ceil(asLongDiseno / varLong.areaCm2));
  const asLongCol = nVarLong * varLong.areaCm2;

  // Acero transversal por metro de largo (cm2/m)
  const asTransMin = (fy >= 4200 ? 0.0018 : 0.002) * 100 * hz;
  const sTransRaw = (varTrans.areaCm2 * 100) / asTransMin;
  const sTrans = Math.max(10, Math.min(30, Math.floor(sTransRaw / 2.5) * 2.5));
  const asTransCol = (varTrans.areaCm2 * 100) / sTrans;

  return {
    tipo: "combinada",
    d,
    xCol1,
    xCol2,
    excServ,
    sigmaIzqKgCm2,
    sigmaDerKgCm2,
    sigmaMax,
    qAdm,
    muMaxTonM,
    vuMaxTon,
    phiVcCortTon,
    nVarLong,
    asLongCol,
    varLong,
    sTrans,
    asTransCol,
    varTrans,
    cumpleSuelo,
    cumpleCort,
    cumple: cumpleSuelo && cumpleCort,
  };
}

function sigmaDerKgKgCm2(val) {
  return val;
}

// ============================================================================
// COMPONENTE PRINCIPAL
// ============================================================================

export default function Cimentacion() {
  const [tipoZapata, setTipoZapata] = useState("aislada"); // 'aislada' | 'combinada'

  const [aisladaParams, setAisladaParams] = useState({
    bZap: 1.8,
    lZap: 1.8,
    hz: 45,
    bCol: 40,
    hCol: 40,
    pServ: 50,
    pu: 72,
    qAdm: 1.8,
    fc: 210,
    fy: 4200,
    r: 7.5,
    varilla: "1/2",
  });

  const [combParams, setCombParams] = useState({
    bZap: 1.6,
    lZap: 4.4,
    hz: 50,
    distCol: 2.8,
    p1Serv: 48,
    p2Serv: 62,
    p1Ult: 68,
    p2Ult: 88,
    c1Col: 35,
    c2Col: 40,
    qAdm: 1.8,
    fc: 210,
    fy: 4200,
    r: 7.5,
    varLong: "5/8",
    varTrans: "1/2",
  });

  const svgRef = useRef(null);

  const resAislada = useMemo(() => calcularZapataAislada(aisladaParams), [aisladaParams]);
  const resComb = useMemo(() => calcularZapataCombinada(combParams), [combParams]);
  const resActivo = tipoZapata === "aislada" ? resAislada : resComb;

  const onChange = (setter) => (e) => {
    const { name, value } = e.target;
    setter((prev) => ({
      ...prev,
      [name]: value === "" ? "" : isNaN(Number(value)) ? value : Number(value),
    }));
  };

  // Exportar Excel (.xlsx)
  const exportarExcel = () => {
    if (resActivo.error) return;
    let rows = [];
    if (tipoZapata === "aislada") {
      rows = [
        ["CIMENTACIÓN ESTRUCTURAL — ZAPATA AISLADA (NORMA E.060)", "", ""],
        [],
        ["PARÁMETRO", "VALOR", "UNIDAD"],
        ["Ancho B / Largo L", `${aisladaParams.bZap} x ${aisladaParams.lZap}`, "m"],
        ["Peralte hz", aisladaParams.hz, "cm"],
        ["Columna b x h", `${aisladaParams.bCol} x ${aisladaParams.hCol}`, "cm"],
        ["Carga servicio P / Última Pu", `${aisladaParams.pServ} / ${aisladaParams.pu}`, "ton"],
        ["q_adm / f'c / fy", `${aisladaParams.qAdm} / ${aisladaParams.fc} / ${aisladaParams.fy}`, "kg/cm²"],
        [],
        ["RESULTADO E.060", "VALOR", "UNIDAD"],
        ["Peralte efectivo d", Number(resAislada.d.toFixed(2)), "cm"],
        ["Presión actuante en suelo", Number(resAislada.sigmaServ.toFixed(3)), "kg/cm²"],
        ["Punzonamiento Vu / ØVc", `${resAislada.vuPunzTon.toFixed(2)} / ${resAislada.phiVcPunzTon.toFixed(2)}`, "ton"],
        ["Corte unidireccional Vu / ØVc", `${resAislada.vuCortTon.toFixed(2)} / ${resAislada.phiVcCortTon.toFixed(2)}`, "ton"],
        ["Armadura ambos sentidos", `${resAislada.varilla.nombre} @ ${resAislada.s} cm`, "-"],
        ["Acero colocado", Number(resAislada.asCol.toFixed(2)), "cm²/m"],
      ];
    } else {
      rows = [
        ["CIMENTACIÓN ESTRUCTURAL — ZAPATA COMBINADA (NORMA E.060)", "", ""],
        [],
        ["PARÁMETRO", "VALOR", "UNIDAD"],
        ["Ancho B / Largo L", `${combParams.bZap} x ${combParams.lZap}`, "m"],
        ["Peralte hz / Distancia entre ejes", `${combParams.hz} cm / ${combParams.distCol} m`, "-"],
        ["Cargas servicio P1 / P2", `${combParams.p1Serv} / ${combParams.p2Serv}`, "ton"],
        ["Cargas últimas Pu1 / Pu2", `${combParams.p1Ult} / ${combParams.p2Ult}`, "ton"],
        ["q_adm / f'c / fy", `${combParams.qAdm} / ${combParams.fc} / ${combParams.fy}`, "kg/cm²"],
        [],
        ["RESULTADO E.060", "VALOR", "UNIDAD"],
        ["Peralte efectivo d", Number(resComb.d.toFixed(2)), "cm"],
        ["Excentricidad de resultante", Number(resComb.excServ.toFixed(3)), "m"],
        ["Esfuerzo en suelo (Izq / Der)", `${resComb.sigmaIzqKgCm2.toFixed(3)} / ${resComb.sigmaDerKgCm2.toFixed(3)}`, "kg/cm²"],
        ["Momento flector máx (Mu)", Number(resComb.muMaxTonM.toFixed(2)), "ton·m"],
        ["Cortante máx Vu / ØVc", `${resComb.vuMaxTon.toFixed(2)} / ${resComb.phiVcCortTon.toFixed(2)}`, "ton"],
        ["Acero longitudinal", `${resComb.nVarLong} ${resComb.varLong.nombre} (As = ${resComb.asLongCol.toFixed(2)} cm²)`, "-"],
        ["Acero transversal", `${resComb.varTrans.nombre} @ ${resComb.sTrans} cm (As = ${resComb.asTransCol.toFixed(2)} cm²/m)`, "-"],
      ];
    }

    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws["!cols"] = [{ wch: 40 }, { wch: 26 }, { wch: 14 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Cimentacion E.060");
    XLSX.writeFile(wb, `zapata_${tipoZapata}_E060.xlsx`);
  };

  // Exportar SVG
  const exportarSVG = () => {
    if (!svgRef.current) return;
    const svgString = new XMLSerializer().serializeToString(svgRef.current);
    const blob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `plano_zapata_${tipoZapata}_E060.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Exportar PDF
  const exportarPDF = () => {
    if (resActivo.error || !svgRef.current) return;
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
      pdf.text(
        `Memoria de Cimentación — ${tipoZapata === "aislada" ? "Zapata Aislada" : "Zapata Combinada"} (Norma E.060)`,
        14,
        16
      );

      pdf.addImage(imgData, "PNG", 12, 22, 186, 117);

      let yPos = 148;
      pdf.setFontSize(11);
      pdf.text("Verificaciones y Acero de Refuerzo (RNE E.060):", 14, yPos);
      yPos += 7;
      pdf.setFontSize(9.5);

      const lines =
        tipoZapata === "aislada"
          ? [
              `• Dimensiones: ${aisladaParams.bZap} x ${aisladaParams.lZap} m | hz = ${aisladaParams.hz} cm | d = ${resAislada.d.toFixed(1)} cm`,
              `• Presión de contacto: σ = ${resAislada.sigmaServ.toFixed(2)} kg/cm² vs q_adm = ${aisladaParams.qAdm} kg/cm²`,
              `• Punzonamiento: Vu = ${resAislada.vuPunzTon.toFixed(1)} t vs ØVc = ${resAislada.phiVcPunzTon.toFixed(1)} t | Corte: Vu = ${resAislada.vuCortTon.toFixed(1)} t vs ØVc = ${resAislada.phiVcCortTon.toFixed(1)} t`,
              `• Parrilla inferior (2 sentidos): ${resAislada.varilla.nombre} @ ${resAislada.s} cm (As = ${resAislada.asCol.toFixed(2)} cm²/m)`,
            ]
          : [
              `• Dimensiones: ${combParams.bZap} x ${combParams.lZap} m | hz = ${combParams.hz} cm | Ejes separadas ${combParams.distCol} m`,
              `• Esfuerzos bajo zapata: Izq = ${resComb.sigmaIzqKgCm2.toFixed(2)} kg/cm² | Der = ${resComb.sigmaDerKgCm2.toFixed(2)} kg/cm² (q_adm = ${combParams.qAdm} kg/cm²)`,
              `• Momento máx Mu = ${resComb.muMaxTonM.toFixed(2)} ton·m | Cortante Vu = ${resComb.vuMaxTon.toFixed(1)} t vs ØVc = ${resComb.phiVcCortTon.toFixed(1)} t`,
              `• Acero longitudinal: ${resComb.nVarLong} ${resComb.varLong.nombre} (As = ${resComb.asLongCol.toFixed(2)} cm²) | Transversal: ${resComb.varTrans.nombre} @ ${resComb.sTrans} cm`,
            ];

      lines.forEach((line) => {
        pdf.text(line, 14, yPos);
        yPos += 6.5;
      });

      pdf.save(`memoria_zapata_${tipoZapata}_E060.pdf`);
    };
    img.src = url;
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 p-4 md:p-6 font-sans">
      <div className="max-w-7xl mx-auto">
        {/* Cabecera */}
        <header className="bg-white border border-slate-200 rounded-xl p-4 md:p-5 shadow-sm flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 text-xs font-bold bg-red-700 text-white rounded">
                RNE E.060
              </span>
              <h1 className="text-xl md:text-2xl font-bold">
                Diseño de Cimentaciones Estructurales
              </h1>
            </div>
            <p className="text-sm text-slate-500 mt-1">
              Zapata aislada y zapata combinada con corte SVG, acero de refuerzo y exportación a PDF / Excel
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              onClick={exportarSVG}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-semibold bg-sky-600 hover:bg-sky-700 text-white cursor-pointer"
            >
              <Download className="w-4 h-4" /> SVG
            </button>
            <button
              onClick={exportarExcel}
              disabled={!!resActivo.error}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-semibold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" /> Excel (.xlsx)
            </button>
            <button
              onClick={exportarPDF}
              disabled={!!resActivo.error}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-semibold bg-rose-600 hover:bg-rose-700 disabled:opacity-50 text-white cursor-pointer"
            >
              <FileText className="w-4 h-4" /> PDF
            </button>
          </div>
        </header>

        {/* Pestañas: Zapata Aislada / Zapata Combinada */}
        <div className="grid grid-cols-2 max-w-sm mt-5 bg-slate-200/80 p-1 rounded-xl">
          <button
            onClick={() => setTipoZapata("aislada")}
            className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-sm font-semibold cursor-pointer transition ${
              tipoZapata === "aislada" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
            }`}
          >
            <Square className="w-4 h-4" /> Zapata Aislada
          </button>
          <button
            onClick={() => setTipoZapata("combinada")}
            className={`flex items-center justify-center gap-2 py-2 px-3 rounded-lg text-sm font-semibold cursor-pointer transition ${
              tipoZapata === "combinada" ? "bg-white text-slate-900 shadow-sm" : "text-slate-600"
            }`}
          >
            <Columns className="w-4 h-4" /> Zapata Combinada
          </button>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 mt-5">
          {/* Panel Izquierdo: Parámetros */}
          <div className="lg:col-span-4 bg-white border border-slate-200 rounded-xl p-5 shadow-sm h-fit">
            {tipoZapata === "aislada" ? (
              <>
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 border-b pb-2 mb-3">
                  Geometría y Columna
                </h2>
                <div className="grid grid-cols-2 gap-3">
                  <InputNum label="Ancho B (m)" name="bZap" value={aisladaParams.bZap} step="0.1" onChange={onChange(setAisladaParams)} />
                  <InputNum label="Largo L (m)" name="lZap" value={aisladaParams.lZap} step="0.1" onChange={onChange(setAisladaParams)} />
                  <InputNum label="Peralte hz (cm)" name="hz" value={aisladaParams.hz} step="5" onChange={onChange(setAisladaParams)} />
                  <InputNum label="Recubr. r (cm)" name="r" value={aisladaParams.r} step="0.5" onChange={onChange(setAisladaParams)} />
                  <InputNum label="Columna b (cm)" name="bCol" value={aisladaParams.bCol} step="5" onChange={onChange(setAisladaParams)} />
                  <InputNum label="Columna h (cm)" name="hCol" value={aisladaParams.hCol} step="5" onChange={onChange(setAisladaParams)} />
                </div>

                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 border-b pb-2 mt-4 mb-3">
                  Cargas, Suelo y Acero
                </h2>
                <div className="grid grid-cols-2 gap-3">
                  <InputNum label="P servicio (ton)" name="pServ" value={aisladaParams.pServ} step="2" onChange={onChange(setAisladaParams)} />
                  <InputNum label="Pu última (ton)" name="pu" value={aisladaParams.pu} step="2" onChange={onChange(setAisladaParams)} />
                  <InputNum label="q_adm (kg/cm²)" name="qAdm" value={aisladaParams.qAdm} step="0.1" onChange={onChange(setAisladaParams)} />
                  <InputNum label="f'c (kg/cm²)" name="fc" value={aisladaParams.fc} step="35" onChange={onChange(setAisladaParams)} />
                </div>
                <div className="mt-3">
                  <SelectVarilla label="Varilla de Parrilla" name="varilla" value={aisladaParams.varilla} onChange={onChange(setAisladaParams)} />
                </div>
              </>
            ) : (
              <>
                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 border-b pb-2 mb-3">
                  Geometría Zapata Combinada
                </h2>
                <div className="grid grid-cols-2 gap-3">
                  <InputNum label="Ancho B (m)" name="bZap" value={combParams.bZap} step="0.1" onChange={onChange(setCombParams)} />
                  <InputNum label="Largo L (m)" name="lZap" value={combParams.lZap} step="0.1" onChange={onChange(setCombParams)} />
                  <InputNum label="Peralte hz (cm)" name="hz" value={combParams.hz} step="5" onChange={onChange(setCombParams)} />
                  <InputNum label="Dist. ejes (m)" name="distCol" value={combParams.distCol} step="0.1" onChange={onChange(setCombParams)} />
                  <InputNum label="Col 1 c1 (cm)" name="c1Col" value={combParams.c1Col} step="5" onChange={onChange(setCombParams)} />
                  <InputNum label="Col 2 c2 (cm)" name="c2Col" value={combParams.c2Col} step="5" onChange={onChange(setCombParams)} />
                </div>

                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 border-b pb-2 mt-4 mb-3">
                  Cargas y Suelo
                </h2>
                <div className="grid grid-cols-2 gap-3">
                  <InputNum label="P1 serv (ton)" name="p1Serv" value={combParams.p1Serv} step="2" onChange={onChange(setCombParams)} />
                  <InputNum label="P2 serv (ton)" name="p2Serv" value={combParams.p2Serv} step="2" onChange={onChange(setCombParams)} />
                  <InputNum label="Pu1 últ (ton)" name="p1Ult" value={combParams.p1Ult} step="2" onChange={onChange(setCombParams)} />
                  <InputNum label="Pu2 últ (ton)" name="p2Ult" value={combParams.p2Ult} step="2" onChange={onChange(setCombParams)} />
                  <InputNum label="q_adm (kg/cm²)" name="qAdm" value={combParams.qAdm} step="0.1" onChange={onChange(setCombParams)} />
                  <InputNum label="f'c (kg/cm²)" name="fc" value={combParams.fc} step="35" onChange={onChange(setCombParams)} />
                </div>

                <h2 className="text-xs font-bold uppercase tracking-wider text-slate-500 border-b pb-2 mt-4 mb-3">
                  Acero Longitudinal y Transversal
                </h2>
                <div className="space-y-3">
                  <SelectVarilla label="Varilla Longitudinal" name="varLong" value={combParams.varLong} onChange={onChange(setCombParams)} />
                  <SelectVarilla label="Varilla Transversal" name="varTrans" value={combParams.varTrans} onChange={onChange(setCombParams)} />
                </div>
              </>
            )}

            {resActivo.error && (
              <div className="mt-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium">
                {resActivo.error}
              </div>
            )}
          </div>

          {/* Panel Derecho: SVG + Resultados */}
          <div className="lg:col-span-8 space-y-5">
            <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
              {tipoZapata === "aislada" ? (
                <CorteZapataAisladaSVG svgRef={svgRef} res={resAislada} params={aisladaParams} />
              ) : (
                <CorteZapataCombinadaSVG svgRef={svgRef} res={resComb} params={combParams} />
              )}
            </div>

            {!resActivo.error && (
              <>
                <div
                  className={`flex items-center gap-3 p-3.5 rounded-xl border text-sm font-semibold ${
                    resActivo.cumple
                      ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                      : "bg-amber-50 border-amber-300 text-amber-900"
                  }`}
                >
                  {resActivo.cumple ? (
                    <>
                      <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0" />
                      <span>Diseño conforme con capacidad portante y cortante/punzonamiento según Norma E.060.</span>
                    </>
                  ) : (
                    <>
                      <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
                      <span>Verifica dimensiones de zapata o peralte hz: algún esfuerzo supera los límites de la Norma E.060.</span>
                    </>
                  )}
                </div>

                {tipoZapata === "aislada" ? (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <MetricCard label="Esfuerzo Suelo" value={`${resAislada.sigmaServ.toFixed(2)} kg/cm²`} sub={`q_adm = ${aisladaParams.qAdm} kg/cm²`} />
                    <MetricCard label="Punzonamiento" value={`${resAislada.vuPunzTon.toFixed(1)} / ${resAislada.phiVcPunzTon.toFixed(1)} t`} sub="Vu / ØVc (d/2)" />
                    <MetricCard label="Corte Unidirec." value={`${resAislada.vuCortTon.toFixed(1)} / ${resAislada.phiVcCortTon.toFixed(1)} t`} sub="Vu / ØVc (d)" />
                    <MetricCard label="Armadura" value={`${resAislada.varilla.nombre} @ ${resAislada.s} cm`} sub={`As = ${resAislada.asCol.toFixed(2)} cm²/m`} />
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <MetricCard
                      label="Esfuerzos Suelo"
                      value={`${resComb.sigmaIzqKgCm2.toFixed(2)} / ${resComb.sigmaDerKgCm2.toFixed(2)}`}
                      sub={`Izq / Der (kg/cm²) | e = ${resComb.excServ.toFixed(2)} m`}
                    />
                    <MetricCard label="Momento Máx Mu" value={`${resComb.muMaxTonM.toFixed(2)} ton·m`} sub={`Peralte d = ${resComb.d.toFixed(1)} cm`} />
                    <MetricCard label="Cortante Máx" value={`${resComb.vuMaxTon.toFixed(1)} / ${resComb.phiVcCortTon.toFixed(1)} t`} sub="Vu / ØVc" />
                    <MetricCard
                      label="Acero Longitudinal"
                      value={`${resComb.nVarLong} ${resComb.varLong.nombre}`}
                      sub={`As = ${resComb.asLongCol.toFixed(2)} cm² | Trans @ ${resComb.sTrans} cm`}
                    />
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// PLANOS SVG DE ZAPATA AISLADA Y ZAPATA COMBINADA
// ============================================================================

function CorteZapataAisladaSVG({ svgRef, res, params }) {
  const bZap = Math.max(0.8, Number(params.bZap) || 1.8);
  const hz = Math.max(25, Number(params.hz) || 45);
  const bCol = Math.max(20, Number(params.bCol) || 40);
  const r = Math.max(5, Number(params.r) || 7.5);

  const viewW = 780;
  const viewH = 450;
  const cx = 370;

  const zapW = Math.min(500, Math.max(220, bZap * 210));
  const zapH = Math.min(130, Math.max(55, hz * 1.6));
  const colW = Math.min(zapW * 0.45, Math.max(36, bCol * 1.5));
  const colH = 95;

  const zapX = cx - zapW / 2;
  const zapY = 230;
  const colX = cx - colW / 2;
  const colY = zapY - colH;

  const rPx = Math.min(zapH * 0.35, Math.max(10, r * 1.5));
  const yRef = zapY + zapH - rPx;
  const sPx = res.error ? 22 : Math.max(12, Math.min(34, res.s * 1.1));
  const nPuntos = Math.max(4, Math.floor((zapW - 28) / sPx) + 1);

  return (
    <svg ref={svgRef} viewBox={`0 0 ${viewW} ${viewH}`} className="w-full h-auto bg-white rounded-lg border border-slate-200">
      <text x="20" y="28" fontSize="14" fontWeight="bold" fill="#0f172a">
        CORTE TÍPICO — ZAPATA AISLADA DE CONCRETO ARMADO (E.060)
      </text>
      <text x="20" y="46" fontSize="11" fill="#475569">
        Planta {params.bZap} x {params.lZap} m | hz = {hz} cm | q_adm = {params.qAdm} kg/cm² | f'c = {params.fc} kg/cm²
      </text>

      {/* Terreno y carga P */}
      <line x1="60" y1={colY + 35} x2="680" y2={colY + 35} stroke="#78716c" strokeWidth="1.5" strokeDasharray="7 4" />
      <text x="675" y={colY + 29} textAnchor="end" fontSize="10.5" fill="#57534e" fontWeight="bold">N.T.N.</text>

      <line x1={cx} y1={colY - 38} x2={cx} y2={colY - 4} stroke="#0f172a" strokeWidth="2.2" />
      <polygon points={`${cx},${colY - 2} ${cx - 5},${colY - 12} ${cx + 5},${colY - 12}`} fill="#0f172a" />
      <text x={cx + 10} y={colY - 20} fontSize="11.5" fontWeight="bold" fill="#0f172a">P = {params.pServ} t</text>

      {/* Columna y Zapata */}
      <rect x={colX} y={colY} width={colW} height={colH} fill="#cbd5e1" stroke="#1e293b" strokeWidth="2" />
      <rect x={zapX} y={zapY} width={zapW} height={zapH} fill="#e2e8f0" stroke="#1e293b" strokeWidth="2.4" />

      {/* Acero de zapata y bastones */}
      <polyline
        points={`${zapX + 12},${yRef - 14} ${zapX + 12},${yRef} ${zapX + zapW - 12},${yRef} ${zapX + zapW - 12},${yRef - 14}`}
        fill="none"
        stroke="#dc2626"
        strokeWidth="2.5"
      />
      <polyline
        points={`${colX + 8},${colY + 8} ${colX + 8},${yRef - 3} ${colX - 18},${yRef - 3}`}
        fill="none"
        stroke="#dc2626"
        strokeWidth="2.2"
      />
      <polyline
        points={`${colX + colW - 8},${colY + 8} ${colX + colW - 8},${yRef - 3} ${colX + colW + 18},${yRef - 3}`}
        fill="none"
        stroke="#dc2626"
        strokeWidth="2.2"
      />

      {Array.from({ length: nPuntos }, (_, i) => {
        const px = zapX + 14 + (i * (zapW - 28)) / (nPuntos - 1);
        return <circle key={i} cx={px} cy={yRef - 4.5} r="3.2" fill="#1d4ed8" />;
      })}

      {/* Cotas */}
      <line x1={zapX} y1={zapY + zapH + 18} x2={zapX + zapW} y2={zapY + zapH + 18} stroke="#334155" strokeWidth="1.2" />
      <text x={cx} y={zapY + zapH + 34} textAnchor="middle" fontSize="12" fontWeight="bold" fill="#0f172a">
        B = {params.bZap} m (L = {params.lZap} m)
      </text>

      <line x1={zapX + zapW + 18} y1={zapY} x2={zapX + zapW + 18} y2={zapY + zapH} stroke="#334155" strokeWidth="1.2" />
      <text x={zapX + zapW + 25} y={zapY + zapH / 2 + 4} fontSize="12" fontWeight="bold" fill="#0f172a">
        hz = {hz} cm
      </text>

      {!res.error && (
        <g transform="translate(60, 385)">
          <rect x="0" y="0" width="660" height="46" rx="6" fill="#f8fafc" stroke="#cbd5e1" />
          <text x="14" y="20" fontSize="11.5" fontWeight="bold" fill="#0f172a">
            Parrilla Inferior Ambos Sentidos: {res.varilla.nombre} @ {res.s} cm (As = {res.asCol.toFixed(2)} cm²/m)
          </text>
          <text x="14" y="36" fontSize="11" fill="#475569">
            Peralte efectivo d = {res.d.toFixed(1)} cm | Esfuerzo suelo σ = {res.sigmaServ.toFixed(2)} kg/cm² | Punzonamiento Vu = {res.vuPunzTon.toFixed(1)} t
          </text>
        </g>
      )}
    </svg>
  );
}

function CorteZapataCombinadaSVG({ svgRef, res, params }) {
  const lZap = Math.max(1.2, Number(params.lZap) || 4.4);
  const hz = Math.max(25, Number(params.hz) || 50);
  const distCol = Math.max(0.5, Number(params.distCol) || 2.8);
  const r = Math.max(5, Number(params.r) || 7.5);

  const viewW = 780;
  const viewH = 450;

  const zapW = 540;
  const zapX = 110;
  const zapY = 235;
  const zapH = Math.min(120, Math.max(55, hz * 1.4));
  const colH = 90;

  const x1Rel = res.error ? 0.25 : res.xCol1 / lZap;
  const x2Rel = res.error ? 0.75 : res.xCol2 / lZap;

  const col1X = zapX + x1Rel * zapW;
  const col2X = zapX + x2Rel * zapW;
  const col1W = Math.max(28, ((Number(params.c1Col) || 35) / 100) * (zapW / lZap));
  const col2W = Math.max(28, ((Number(params.c2Col) || 40) / 100) * (zapW / lZap));

  const rPx = Math.min(zapH * 0.35, Math.max(10, r * 1.4));
  const yInf = zapY + zapH - rPx;
  const ySup = zapY + rPx;

  return (
    <svg ref={svgRef} viewBox={`0 0 ${viewW} ${viewH}`} className="w-full h-auto bg-white rounded-lg border border-slate-200">
      <text x="20" y="28" fontSize="14" fontWeight="bold" fill="#0f172a">
        CORTE LONGITUDINAL — ZAPATA COMBINADA DE DOS COLUMNAS (E.060)
      </text>
      <text x="20" y="46" fontSize="11" fill="#475569">
        Largo L = {lZap} m | Ancho B = {params.bZap} m | hz = {hz} cm | Separación ejes = {distCol} m
      </text>

      {/* Cargas P1 y P2 */}
      <line x1={col1X} y1={zapY - colH - 36} x2={col1X} y2={zapY - colH - 4} stroke="#0f172a" strokeWidth="2.2" />
      <polygon points={`${col1X},${zapY - colH - 2} ${col1X - 5},${zapY - colH - 12} ${col1X + 5},${zapY - colH - 12}`} fill="#0f172a" />
      <text x={col1X} y={zapY - colH - 42} textAnchor="middle" fontSize="11" fontWeight="bold" fill="#0f172a">
        P1 = {params.p1Serv} t
      </text>

      <line x1={col2X} y1={zapY - colH - 36} x2={col2X} y2={zapY - colH - 4} stroke="#0f172a" strokeWidth="2.2" />
      <polygon points={`${col2X},${zapY - colH - 2} ${col2X - 5},${zapY - colH - 12} ${col2X + 5},${zapY - colH - 12}`} fill="#0f172a" />
      <text x={col2X} y={zapY - colH - 42} textAnchor="middle" fontSize="11" fontWeight="bold" fill="#0f172a">
        P2 = {params.p2Serv} t
      </text>

      {/* Columnas y Zapata */}
      <rect x={col1X - col1W / 2} y={zapY - colH} width={col1W} height={colH} fill="#cbd5e1" stroke="#1e293b" strokeWidth="2" />
      <rect x={col2X - col2W / 2} y={zapY - colH} width={col2W} height={colH} fill="#cbd5e1" stroke="#1e293b" strokeWidth="2" />
      <rect x={zapX} y={zapY} width={zapW} height={zapH} fill="#e2e8f0" stroke="#1e293b" strokeWidth="2.4" />

      {/* Acero Longitudinal Superior e Inferior */}
      <line x1={zapX + 14} y1={ySup} x2={zapX + zapW - 14} y2={ySup} stroke="#dc2626" strokeWidth="2.4" strokeDasharray="8 3" />
      <polyline
        points={`${zapX + 14},${yInf - 12} ${zapX + 14},${yInf} ${zapX + zapW - 14},${yInf} ${zapX + zapW - 14},${yInf - 12}`}
        fill="none"
        stroke="#dc2626"
        strokeWidth="2.5"
      />

      {/* Cota Largo L y Separación entre ejes */}
      <line x1={col1X} y1={zapY - 12} x2={col2X} y2={zapY - 12} stroke="#0f766e" strokeWidth="1.4" />
      <text x={(col1X + col2X) / 2} y={zapY - 18} textAnchor="middle" fontSize="11" fontWeight="bold" fill="#0f766e">
        {distCol} m
      </text>

      <line x1={zapX} y1={zapY + zapH + 18} x2={zapX + zapW} y2={zapY + zapH + 18} stroke="#334155" strokeWidth="1.2" />
      <text x={zapX + zapW / 2} y={zapY + zapH + 34} textAnchor="middle" fontSize="12" fontWeight="bold" fill="#0f172a">
        L = {lZap} m | hz = {hz} cm
      </text>

      {!res.error && (
        <g transform="translate(60, 385)">
          <rect x="0" y="0" width="660" height="46" rx="6" fill="#f8fafc" stroke="#cbd5e1" />
          <text x="14" y="20" fontSize="11.5" fontWeight="bold" fill="#0f172a">
            Longitudinal: {res.nVarLong} {res.varLong.nombre} (As = {res.asLongCol.toFixed(2)} cm²) | Transversal: {res.varTrans.nombre} @ {res.sTrans} cm
          </text>
          <text x="14" y="36" fontSize="11" fill="#475569">
            Esfuerzos suelo: Izq = {res.sigmaIzqKgCm2.toFixed(2)} kg/cm² | Der = {res.sigmaDerKgCm2.toFixed(2)} kg/cm² | Mu máx = {res.muMaxTonM.toFixed(2)} t·m
          </text>
        </g>
      )}
    </svg>
  );
}

// ============================================================================
// COMPONENTES AUXILIARES
// ============================================================================

function InputNum({ label, name, value, step = "1", onChange }) {
  return (
    <div>
      <label className="block text-xs font-semibold text-slate-600 mb-1">{label}</label>
      <input
        type="number"
        name={name}
        value={value}
        step={step}
        onChange={onChange}
        className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500"
      />
    </div>
  );
}

function SelectVarilla({ label, name, value, onChange }) {
  return (
    <div>
      <label className="block text-xs font-semibold text-slate-600 mb-1">{label}</label>
      <select
        name={name}
        value={value}
        onChange={onChange}
        className="w-full px-2.5 py-1.5 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-sky-500"
      >
        {VARILLAS.map((v) => (
          <option key={v.id} value={v.id}>
            {v.nombre} — Área: {v.areaCm2} cm²
          </option>
        ))}
      </select>
    </div>
  );
}

function MetricCard({ label, value, sub }) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-3.5 shadow-sm">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className="text-base font-bold text-slate-900 mt-1">{value}</div>
      {sub && <div className="text-xs text-slate-500 mt-0.5">{sub}</div>}
    </div>
  );
}