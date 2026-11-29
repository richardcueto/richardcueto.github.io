import { useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { jsPDF } from "jspdf";
import { FileSpreadsheet, FileText, Download, RefreshCw, ShieldCheck, AlertTriangle } from "lucide-react";

const VARILLAS = [
  { id: "3/8", nombre: 'Ø 3/8" (9.5 mm)', diamMm: 9.53, areaCm2: 0.71 },
  { id: "1/2", nombre: 'Ø 1/2" (12.7 mm)', diamMm: 12.7, areaCm2: 1.29 },
  { id: "5/8", nombre: 'Ø 5/8" (15.9 mm)', diamMm: 15.88, areaCm2: 1.99 },
  { id: "3/4", nombre: 'Ø 3/4" (19.1 mm)', diamMm: 19.05, areaCm2: 2.84 },
];

function calcularEstructural(p) {
  const b = Number(p.b);
  const y = Number(p.y);
  const bl = Number(p.bordeLibre);
  const z = Number(p.z);
  const eCm = Number(p.espesorCm);
  const rCm = Number(p.recubrimientoCm);
  const fc = Number(p.fc); // kg/cm2
  const fy = Number(p.fy); // kg/cm2
  const dobleMalla = Boolean(p.dobleMalla);

  const varPrincipal = VARILLAS.find((v) => v.id === p.varPrincipal) || VARILLAS[1];
  const varReparticion = VARILLAS.find((v) => v.id === p.varReparticion) || VARILLAS[0];

  if (b < 0 || y <= 0 || bl < 0 || z < 0 || eCm <= 8 || rCm <= 1 || fc <= 0 || fy <= 0) {
    return { error: "Revisa que las dimensiones, espesor (> 8 cm), recubrimiento y resistencias sean válidos." };
  }

  const hTotal = y + bl; // m
  const eM = eCm / 100; // m
  const dCm = eCm - rCm - varPrincipal.diamMm / 20; // peralte efectivo en cm

  if (dCm <= 2) {
    return { error: "El espesor es demasiado pequeño para el recubrimiento elegido." };
  }

  // Cargas hidráulicas (gamma_w = 1000 kg/m3 = 1.0 ton/m3)
  // Empuje horizontal: Fh = 0.5 * gamma_w * y^2 (ton/m)
  const empujeFh = 0.5 * 1.0 * y * y;
  // Longitud inclinada sumergida factorizada por talud Z
  const factorTalud = Math.sqrt(1 + z * z);
  // Momento de servicio en la base del muro (ton-m/m)
  const mServicio = (1 / 6) * 1.0 * Math.pow(y, 3) * factorTalud;
  // Momento último (factor de carga hidráulica ACI 350 = 1.6) en kg-cm por metro de ancho (b_ancho = 100 cm)
  const muTonM = 1.6 * mServicio;
  const muKgCm = muTonM * 100000;

  // Diseño por flexión (b_ancho = 100 cm, phi = 0.90)
  const phi = 0.9;
  const bAncho = 100; // cm
  const rn = muKgCm / (phi * bAncho * dCm * dCm);
  const term = 1 - (2 * rn) / (0.85 * fc);

  let fallaCortanteOFlexion = false;
  let rhoReq = 0;
  if (term <= 0) {
    fallaCortanteOFlexion = true;
    rhoReq = 0.025;
  } else {
    rhoReq = ((0.85 * fc) / fy) * (1 - Math.sqrt(term));
  }

  // Acero requerido por flexión (cm2/m)
  const asFlexion = rhoReq * bAncho * dCm;

  // Acero mínimo por temperatura/retracción (rho_min = 0.0020 para fy=4200, ajustado por fy)
  const rhoMin = fy >= 4200 ? 0.002 : 0.0025;
  const asMinTotal = rhoMin * bAncho * eCm;
  const asMinPorCara = dobleMalla ? asMinTotal * 0.5 : asMinTotal;

  // Acero de diseño gobernante en cara traccionada (cm2/m)
  const asDisenoPrincipal = Math.max(asFlexion, asMinPorCara);
  const asDisenoReparticion = asMinPorCara;

  // Separaciones máximas normativas (cm)
  const sMaxNorma = Math.min(3 * eCm, 30);

  // Separación calculada (redondeada hacia abajo a múltiplos de 2.5 cm)
  const sRawPrincipal = (varPrincipal.areaCm2 * 100) / asDisenoPrincipal;
  const sPrincipal = Math.max(7.5, Math.min(sMaxNorma, Math.floor(sRawPrincipal / 2.5) * 2.5));

  const sRawReparticion = (varReparticion.areaCm2 * 100) / asDisenoReparticion;
  const sReparticion = Math.max(7.5, Math.min(sMaxNorma, Math.floor(sRawReparticion / 2.5) * 2.5));

  // Acero realmente colocado (cm2/m)
  const asColocadoPrincipal = (varPrincipal.areaCm2 * 100) / sPrincipal;
  const asColocadoReparticion = (varReparticion.areaCm2 * 100) / sReparticion;

  // Cuantía geométrica total aproximada (kg acero / m3 concreto)
  const longDesarrollada = b + 2 * hTotal * factorTalud; // m
  const areaConcretoM2 = longDesarrollada * eM; // m3/m de canal
  const numCapas = dobleMalla ? 2 : 1;
  const pesoAceroTransversalKgM = numCapas * (longDesarrollada * (100 / sPrincipal)) * (varPrincipal.areaCm2 * 0.785);
  const pesoAceroLongitudinalKgM = numCapas * (longDesarrollada * (100 / sReparticion)) * (varReparticion.areaCm2 * 0.785);
  const pesoTotalAceroKgM = pesoAceroTransversalKgM + pesoAceroLongitudinalKgM;
  const cuantiaKgM3 = pesoTotalAceroKgM / areaConcretoM2;

  return {
    hTotal,
    eM,
    dCm,
    empujeFh,
    muTonM,
    asFlexion,
    asMinPorCara,
    asDisenoPrincipal,
    asColocadoPrincipal,
    asColocadoReparticion,
    sPrincipal,
    sReparticion,
    varPrincipal,
    varReparticion,
    dobleMalla,
    areaConcretoM2,
    pesoTotalAceroKgM,
    cuantiaKgM3,
    fallaCortanteOFlexion,
  };
}

export default function diseño_hidraulico_estructural() {
  const [params, setParams] = useState({
    b: 1.5,
    y: 1.2,
    bordeLibre: 0.3,
    z: 1.0,
    espesorCm: 15,
    recubrimientoCm: 4,
    fc: 210,
    fy: 4200,
    varPrincipal: "1/2",
    varReparticion: "3/8",
    dobleMalla: true,
  });

  const svgRef = useRef(null);
  const res = useMemo(() => calcularEstructural(params), [params]);

  const handleChange = (e) => {
    const { name, value, type, checked } = e.target;
    setParams((prev) => ({
      ...prev,
      [name]: type === "checkbox" ? checked : value === "" ? "" : isNaN(Number(value)) ? value : Number(value),
    }));
  };

  const resetDefaults = () => {
    setParams({
      b: 1.5,
      y: 1.2,
      bordeLibre: 0.3,
      z: 1.0,
      espesorCm: 15,
      recubrimientoCm: 4,
      fc: 210,
      fy: 4200,
      varPrincipal: "1/2",
      varReparticion: "3/8",
      dobleMalla: true,
    });
  };

  // Exportar Excel
  const exportarExcel = () => {
    if (res.error) return;
    const rows = [
      ["DISEÑO ESTRUCTURAL DE CANAL TRAPEZOIDAL (CONCRETO ARMADO)", "", ""],
      [],
      ["PARÁMETROS GEOMÉTRICOS Y MATERIALES", "VALOR", "UNIDAD"],
      ["Ancho de solera interior (b)", params.b, "m"],
      ["Tirante de agua (y)", params.y, "m"],
      ["Borde libre (BL)", params.bordeLibre, "m"],
      ["Altura total interior (H)", Number(res.hTotal.toFixed(3)), "m"],
      ["Talud interior (Z H:1V)", params.z, "H:V"],
      ["Espesor de losa y muros (e)", params.espesorCm, "cm"],
      ["Recubrimiento libre (r)", params.recubrimientoCm, "cm"],
      ["Resistencia del concreto (f'c)", params.fc, "kg/cm²"],
      ["Fluencia del acero (fy)", params.fy, "kg/cm²"],
      ["Configuración de refuerzo", params.dobleMalla ? "Doble capa (2 caras)" : "Capa simple (1 cara)", "-"],
      [],
      ["ANÁLISIS Y DISEÑO DE ACERO (POR METRO LINEAL)", "VALOR", "UNIDAD"],
      ["Empuje hidrostático (Fh)", Number(res.empujeFh.toFixed(3)), "ton/m"],
      ["Momento último en base de muro (Mu)", Number(res.muTonM.toFixed(3)), "ton·m/m"],
      ["Peralte efectivo (d)", Number(res.dCm.toFixed(2)), "cm"],
      ["Acero requerido por flexión (As,req)", Number(res.asFlexion.toFixed(2)), "cm²/m"],
      ["Acero mínimo por temperatura (As,min/cara)", Number(res.asMinPorCara.toFixed(2)), "cm²/m"],
      ["Acero principal seleccionado", `${res.varPrincipal.nombre} @ ${res.sPrincipal} cm`, "-"],
      ["Acero principal colocado", Number(res.asColocadoPrincipal.toFixed(2)), "cm²/m"],
      ["Acero repartición/temperatura", `${res.varReparticion.nombre} @ ${res.sReparticion} cm`, "-"],
      ["Acero repartición colocado", Number(res.asColocadoReparticion.toFixed(2)), "cm²/m"],
      ["Volumen de concreto", Number(res.areaConcretoM2.toFixed(3)), "m³/m"],
      ["Peso estimado de acero", Number(res.pesoTotalAceroKgM.toFixed(2)), "kg/m"],
      ["Cuantía volumétrica aproximada", Number(res.cuantiaKgM3.toFixed(1)), "kg/m³"],
    ];

    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws["!cols"] = [{ wch: 42 }, { wch: 24 }, { wch: 14 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Diseño Estructural");
    XLSX.writeFile(wb, "diseno_estructural_canal.xlsx");
  };

  // Exportar SVG directo
  const exportarSVG = () => {
    if (!svgRef.current) return;
    const svgString = new XMLSerializer().serializeToString(svgRef.current);
    const blob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "seccion_estructural_canal.svg";
    a.click();
    URL.revokeObjectURL(url);
  };

  // Exportar PDF
  const exportarPDF = () => {
    if (res.error || !svgRef.current) return;
    const svgString = new XMLSerializer().serializeToString(svgRef.current);
    const svgBlob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(svgBlob);

    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = 1400;
      canvas.height = 860;
      const ctx = canvas.getContext("2d");
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);

      const imgData = canvas.toDataURL("image/png");
      const pdf = new jsPDF("p", "mm", "a4");

      pdf.setFontSize(15);
      pdf.text("Plano y Memoria de Acero Estructural - Canal Trapezoidal", 14, 16);

      pdf.setFontSize(9.5);
      pdf.text(
        `b = ${params.b} m | y = ${params.y} m | BL = ${params.bordeLibre} m | Z = ${params.z} | e = ${params.espesorCm} cm | r = ${params.recubrimientoCm} cm | f'c = ${params.fc} kg/cm²`,
        14,
        23
      );

      pdf.addImage(imgData, "PNG", 12, 28, 186, 114);

      let yPos = 150;
      pdf.setFontSize(11);
      pdf.text("Especificación de Refuerzo y Metrado por Metro Lineal:", 14, yPos);
      yPos += 7;
      pdf.setFontSize(9.5);

      const lineas = [
        `• Configuración: ${params.dobleMalla ? "Doble parrilla (cara interior y exterior)" : "Parrilla simple (1 capa)"}`,
        `• Acero Principal (Transversal): ${res.varPrincipal.nombre} @ ${res.sPrincipal} cm (As colocado = ${res.asColocadoPrincipal.toFixed(2)} cm²/m)`,
        `• Acero Repartición (Longitudinal): ${res.varReparticion.nombre} @ ${res.sReparticion} cm (As colocado = ${res.asColocadoReparticion.toFixed(2)} cm²/m)`,
        `• Momento último en base de muro (Mu): ${res.muTonM.toFixed(3)} ton·m/m | Peralte efectivo (d): ${res.dCm.toFixed(2)} cm`,
        `• Volumen de concreto: ${res.areaConcretoM2.toFixed(3)} m³/m | Peso estimado de acero: ${res.pesoTotalAceroKgM.toFixed(2)} kg/m (${res.cuantiaKgM3.toFixed(1)} kg/m³)`,
      ];

      lineas.forEach((l) => {
        pdf.text(l, 14, yPos);
        yPos += 6;
      });

      pdf.save("seccion_estructural_canal.pdf");
    };
    img.src = url;
  };

  // --- CÁLCULO DE COORDENADAS GEOMÉTRICAS DEL CANAL EN CONCRETO ARMADO (SVG) ---
  const b = Math.max(0, Number(params.b) || 0);
  const yAgua = Math.max(0, Number(params.y) || 0);
  const bl = Math.max(0, Number(params.bordeLibre) || 0);
  const z = Math.max(0, Number(params.z) || 0);
  const h = yAgua + bl;
  const e = Math.max(0.08, (Number(params.espesorCm) || 15) / 100);
  const r = Math.max(0.015, (Number(params.recubrimientoCm) || 4) / 100);

  // Offset horizontal del espesor e en un talud de pendiente 1:Z
  // La normal unitaria al talud (Z, 1) tiene componente horizontal 1/sqrt(1+Z^2) y vertical Z/sqrt(1+Z^2).
  // El desplazamiento horizontal de la cara exterior respecto a la interior a una misma cota Y es: e * sqrt(1 + Z^2)
  const hyp = Math.sqrt(1 + z * z);
  const dxEspesor = e * hyp;
  const dxRecub = r * hyp;

  // Puntos clave en metros (origen x = 0 en el eje de simetría, y = 0 en la solera interior)
  const xSoleraInt = b / 2;
  const xCoronaInt = b / 2 + z * h;
  const yCorona = h;

  // Cara exterior del concreto
  const yFondoExt = -e;
  // Intersección del talud exterior con el fondo exterior (y = -e)
  const xFondoExt = xSoleraInt + dxEspesor - z * e;
  // Intersección del talud exterior con la coronación horizontal (y = h)
  const xCoronaExt = xCoronaInt + dxEspesor;

  // Puntos de la parrilla de acero (offset 'r' hacia adentro desde las caras de concreto)
  const yAceroInfExt = -e + r;
  const xAceroInfExt = xSoleraInt + (dxEspesor - dxRecub) - z * (e - r);
  const xAceroSupExt = xCoronaInt + (dxEspesor - dxRecub);
  const yAceroSup = h - r;

  const yAceroInfInt = -r;
  const xAceroInfInt = xSoleraInt + dxRecub + z * r;
  const xAceroSupInt = xCoronaInt + dxRecub;

  // Nivel de agua
  const xAguaInt = b / 2 + z * yAgua;

  // Escalado al viewport SVG
  const viewW = 820;
  const viewH = 500;
  const padX = 135;
  const padTop = 85;
  const padBottom = 105;

  const anchoTotalM = xCoronaExt * 2;
  const altoTotalM = h + e;

  const escX = anchoTotalM > 0 ? (viewW - padX * 2) / anchoTotalM : 120;
  const escY = altoTotalM > 0 ? (viewH - padTop - padBottom) / altoTotalM : 120;
  const esc = Math.min(escX, escY);

  const cx = viewW / 2;
  const baseSoleraIntPx = viewH - padBottom - e * esc;

  const toPx = (xm, ym) => [cx + xm * esc, baseSoleraIntPx - ym * esc];

  // Polígono cerrado de la sección de concreto armado
  const ptsConcreto = [
    toPx(-xCoronaExt, yCorona),
    toPx(-xCoronaInt, yCorona),
    toPx(-xSoleraInt, 0),
    toPx(xSoleraInt, 0),
    toPx(xCoronaInt, yCorona),
    toPx(xCoronaExt, yCorona),
    toPx(xFondoExt, yFondoExt),
    toPx(-xFondoExt, yFondoExt),
  ]
    .map((pt) => pt.join(","))
    .join(" ");

  // Polígono del agua
  const ptsAgua = [
    toPx(-xAguaInt, yAgua),
    toPx(xAguaInt, yAgua),
    toPx(xSoleraInt, 0),
    toPx(-xSoleraInt, 0),
  ]
    .map((pt) => pt.join(","))
    .join(" ");

  // Líneas de acero principal (exterior e interior)
  const lineaAceroExt = [
    toPx(-xAceroSupExt, yAceroSup),
    toPx(-xAceroInfExt, yAceroInfExt),
    toPx(xAceroInfExt, yAceroInfExt),
    toPx(xAceroSupExt, yAceroSup),
  ]
    .map((pt) => pt.join(","))
    .join(" ");

  const lineaAceroInt = [
    toPx(-xAceroSupInt, yAceroSup),
    toPx(-xAceroInfInt, yAceroInfInt),
    toPx(xAceroInfInt, yAceroInfInt),
    toPx(xAceroSupInt, yAceroSup),
  ]
    .map((pt) => pt.join(","))
    .join(" ");

  // Generar puntos (círculos) de acero longitudinal de repartición a lo largo de la solera y taludes
  const generarPuntosReparticion = () => {
    if (res.error) return [];
    const puntos = [];
    const sepM = res.sReparticion / 100;

    // 1. Solera (capa exterior inferior)
    const nSolera = Math.max(2, Math.floor((2 * xAceroInfExt) / sepM) + 1);
    for (let i = 0; i < nSolera; i++) {
      const t = nSolera === 1 ? 0.5 : i / (nSolera - 1);
      const xm = -xAceroInfExt + t * (2 * xAceroInfExt);
      puntos.push({ x: xm, y: yAceroInfExt, capa: "ext" });
    }

    // 2. Taludes exteriores (izquierdo y derecho)
    const longTaludExt = Math.hypot(xAceroSupExt - xAceroInfExt, yAceroSup - yAceroInfExt);
    const nTaludExt = Math.max(2, Math.floor(longTaludExt / sepM) + 1);
    for (let i = 1; i < nTaludExt; i++) {
      const t = i / (nTaludExt - 1);
      const xm = xAceroInfExt + t * (xAceroSupExt - xAceroInfExt);
      const ym = yAceroInfExt + t * (yAceroSup - yAceroInfExt);
      puntos.push({ x: xm, y: ym, capa: "ext" });
      puntos.push({ x: -xm, y: ym, capa: "ext" });
    }

    // 3. Si es doble malla, agregar capa interior
    if (params.dobleMalla) {
      const nSoleraInt = Math.max(2, Math.floor((2 * xAceroInfInt) / sepM) + 1);
      for (let i = 0; i < nSoleraInt; i++) {
        const t = nSoleraInt === 1 ? 0.5 : i / (nSoleraInt - 1);
        const xm = -xAceroInfInt + t * (2 * xAceroInfInt);
        puntos.push({ x: xm, y: yAceroInfInt, capa: "int" });
      }

      const longTaludInt = Math.hypot(xAceroSupInt - xAceroInfInt, yAceroSup - yAceroInfInt);
      const nTaludInt = Math.max(2, Math.floor(longTaludInt / sepM) + 1);
      for (let i = 1; i < nTaludInt; i++) {
        const t = i / (nTaludInt - 1);
        const xm = xAceroInfInt + t * (xAceroSupInt - xAceroInfInt);
        const ym = yAceroInfInt + t * (yAceroSup - yAceroInfInt);
        puntos.push({ x: xm, y: ym, capa: "int" });
        puntos.push({ x: -xm, y: ym, capa: "int" });
      }
    }

    return puntos;
  };

  const puntosReparticion = generarPuntosReparticion();
  const [pFondoExtDerX, pFondoExtDerY] = toPx(xFondoExt, yFondoExt);
  const [pSoleraDerX, pSoleraDerY] = toPx(xSoleraInt, 0);
  const [pCoronaDerX, pCoronaDerY] = toPx(xCoronaExt, yCorona);
  const [pCoronaIntDerX, pCoronaIntDerY] = toPx(xCoronaInt, yCorona);
  const [pAguaDerX, pAguaDerY] = toPx(xAguaInt, yAgua);

  return (
    <div style={{ fontFamily: "system-ui, sans-serif", maxWidth: 1220, margin: "0 auto", padding: 20, color: "#0f172a" }}>
      {/* Encabezado */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
        <div>
          <h1 style={{ margin: 0, fontSize: 22 }}>Diseño Estructural de Canal Trapezoidal (Concreto Armado)</h1>
          <p style={{ margin: "4px 0 0", color: "#475569", fontSize: 14 }}>
            Definición de sección de concreto, recubrimiento, acero principal y acero de repartición en SVG
          </p>
        </div>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button onClick={resetDefaults} style={btnStyle("#f1f5f9", "#0f172a")}>
            <RefreshCw size={16} /> Valores Base
          </button>
          <button onClick={exportarSVG} style={btnStyle("#0284c7", "#fff")}>
            <Download size={16} /> SVG
          </button>
          <button onClick={exportarExcel} disabled={!!res.error} style={btnStyle("#16a34a", "#fff")}>
            <FileSpreadsheet size={16} /> Excel (.xlsx)
          </button>
          <button onClick={exportarPDF} disabled={!!res.error} style={btnStyle("#dc2626", "#fff")}>
            <FileText size={16} /> PDF
          </button>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "330px 1fr", gap: 20, marginTop: 20 }}>
        {/* Panel lateral de Inputs */}
        <div style={cardStyle}>
          <h2 style={{ marginTop: 0, fontSize: 15, borderBottom: "1px solid #e2e8f0", paddingBottom: 8 }}>
            1. Geometría Hidráulica
          </h2>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <InputField label="Solera b (m)" name="b" value={params.b} step="0.1" onChange={handleChange} />
            <InputField label="Tirante y (m)" name="y" value={params.y} step="0.1" onChange={handleChange} />
            <InputField label="Borde libre (m)" name="bordeLibre" value={params.bordeLibre} step="0.05" onChange={handleChange} />
            <InputField label="Talud Z (H:1V)" name="z" value={params.z} step="0.1" onChange={handleChange} />
          </div>

          <h2 style={{ marginTop: 16, fontSize: 15, borderBottom: "1px solid #e2e8f0", paddingBottom: 8 }}>
            2. Sección de Concreto y Materiales
          </h2>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            <InputField label="Espesor e (cm)" name="espesorCm" value={params.espesorCm} step="1" onChange={handleChange} />
            <InputField label="Recubr. r (cm)" name="recubrimientoCm" value={params.recubrimientoCm} step="0.5" onChange={handleChange} />
            <InputField label="f'c (kg/cm²)" name="fc" value={params.fc} step="10" onChange={handleChange} />
            <InputField label="fy (kg/cm²)" name="fy" value={params.fy} step="100" onChange={handleChange} />
          </div>

          <h2 style={{ marginTop: 16, fontSize: 15, borderBottom: "1px solid #e2e8f0", paddingBottom: 8 }}>
            3. Configuración de Acero
          </h2>
          <div style={{ marginBottom: 10 }}>
            <label style={labelStyle}>Varilla Principal (Transversal)</label>
            <select name="varPrincipal" value={params.varPrincipal} onChange={handleChange} style={inputStyle}>
              {VARILLAS.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.nombre} — {v.areaCm2} cm²
                </option>
              ))}
            </select>
          </div>

          <div style={{ marginBottom: 12 }}>
            <label style={labelStyle}>Varilla Repartición (Longitudinal)</label>
            <select name="varReparticion" value={params.varReparticion} onChange={handleChange} style={inputStyle}>
              {VARILLAS.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.nombre} — {v.areaCm2} cm²
                </option>
              ))}
            </select>
          </div>

          <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
            <input
              type="checkbox"
              name="dobleMalla"
              checked={params.dobleMalla}
              onChange={handleChange}
              style={{ width: 16, height: 16 }}
            />
            Doble malla (refuerzo en ambas caras)
          </label>

          {res.error && (
            <div style={{ marginTop: 12, color: "#b91c1c", background: "#fee2e2", padding: 10, borderRadius: 6, fontSize: 13 }}>
              {res.error}
            </div>
          )}
        </div>

        {/* Plano SVG + Tarjetas de Resultados */}
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div style={cardStyle}>
            <svg
              ref={svgRef}
              viewBox={`0 0 ${viewW} ${viewH}`}
              style={{ width: "100%", height: "auto", background: "#ffffff", borderRadius: 8, border: "1px solid #cbd5e1" }}
            >
              <defs>
                {/* Patrón de achurado para concreto */}
                <pattern id="hatchConcreto" width="10" height="10" patternTransform="rotate(45 0 0)" patternUnits="userSpaceOnUse">
                  <line x1="0" y1="0" x2="0" y2="10" stroke="#94a3b8" strokeWidth="1.2" />
                </pattern>
              </defs>

              {/* Título interno del plano */}
              <text x="20" y="26" fontSize="14" fontWeight="bold" fill="#0f172a">
                SECCIÓN TRANSVERSAL TÍPICA — ARMADO DE CANAL
              </text>
              <text x="20" y="44" fontSize="11" fill="#475569">
                Concreto f'c = {params.fc} kg/cm² | Acero fy = {params.fy} kg/cm² | Recubrimiento r = {params.recubrimientoCm} cm
              </text>

              {/* Lámina de agua */}
              {!res.error && yAgua > 0 && (
                <>
                  <polygon points={ptsAgua} fill="#bae6fd" fillOpacity="0.65" />
                  <line
                    x1={cx - xAguaInt * esc}
                    y1={pAguaDerY}
                    x2={pAguaDerX}
                    y2={pAguaDerY}
                    stroke="#0284c7"
                    strokeWidth="2"
                    strokeDasharray="6 3"
                  />
                  <text x={cx} y={pAguaDerY - 6} textAnchor="middle" fontSize="11" fill="#0369a1" fontWeight="bold">
                    N.A. (y = {yAgua.toFixed(2)} m)
                  </text>
                </>
              )}

              {/* Sección de Concreto Armado (fondo + achurado + contorno) */}
              <polygon points={ptsConcreto} fill="#e2e8f0" />
              <polygon points={ptsConcreto} fill="url(#hatchConcreto)" fillOpacity="0.45" />
              <polygon points={ptsConcreto} fill="none" stroke="#1e293b" strokeWidth="2.5" strokeLinejoin="miter" />

              {/* Acero Principal Exterior (rojo) */}
              {!res.error && (
                <polyline
                  points={lineaAceroExt}
                  fill="none"
                  stroke="#dc2626"
                  strokeWidth="2.6"
                  strokeLinejoin="round"
                />
              )}

              {/* Acero Principal Interior (rojo, si hay doble malla) */}
              {!res.error && params.dobleMalla && (
                <polyline
                  points={lineaAceroInt}
                  fill="none"
                  stroke="#dc2626"
                  strokeWidth="2.4"
                  strokeLinejoin="round"
                />
              )}

              {/* Puntos de Acero Longitudinal de Repartición (azul oscuro) */}
              {!res.error &&
                puntosReparticion.map((pt, idx) => {
                  const [px, py] = toPx(pt.x, pt.y);
                  return <circle key={idx} cx={px} cy={py} r="2.7" fill="#1d4ed8" />;
                })}

              {/* --- COTAS TÉCNICAS --- */}
              {/* Cota Solera b */}
              <line x1={cx - xSoleraInt * esc} y1={pSoleraDerY + 14} x2={pSoleraDerX} y2={pSoleraDerY + 14} stroke="#334155" strokeWidth="1.2" />
              <text x={cx} y={pSoleraDerY + 28} textAnchor="middle" fontSize="12" fontWeight="bold" fill="#0f172a">
                b = {b.toFixed(2)} m
              </text>

              {/* Cota Ancho Total Exterior */}
              <line x1={cx - xFondoExt * esc} y1={pFondoExtDerY + 22} x2={pFondoExtDerX} y2={pFondoExtDerY + 22} stroke="#475569" strokeWidth="1.2" />
              <text x={cx} y={pFondoExtDerY + 37} textAnchor="middle" fontSize="11" fill="#334155">
                Base exterior = {(xFondoExt * 2).toFixed(2)} m
              </text>

              {/* Cota Altura Total H */}
              <line x1={pCoronaDerX + 24} y1={pCoronaDerY} x2={pCoronaDerX + 24} y2={pSoleraDerY} stroke="#334155" strokeWidth="1.2" />
              <line x1={pCoronaDerX + 18} y1={pCoronaDerY} x2={pCoronaDerX + 30} y2={pCoronaDerY} stroke="#334155" strokeWidth="1.2" />
              <line x1={pCoronaDerX + 18} y1={pSoleraDerY} x2={pCoronaDerX + 30} y2={pSoleraDerY} stroke="#334155" strokeWidth="1.2" />
              <text x={pCoronaDerX + 34} y={(pCoronaDerY + pSoleraDerY) / 2 + 4} fontSize="12" fontWeight="bold" fill="#0f172a">
                H = {h.toFixed(2)} m
              </text>

              {/* Cota Espesor de coronación e */}
              <line x1={pCoronaIntDerX} y1={pCoronaDerY - 12} x2={pCoronaDerX} y2={pCoronaDerY - 12} stroke="#0f172a" strokeWidth="1.2" />
              <text x={(pCoronaIntDerX + pCoronaDerX) / 2} y={pCoronaDerY - 18} textAnchor="middle" fontSize="11" fontWeight="bold" fill="#0f172a">
                e = {params.espesorCm} cm
              </text>

              {/* Llamada / Leyenda de Acero en el plano */}
              {!res.error && (
                <g transform={`translate(20, ${viewH - 62})`}>
                  <rect x="0" y="0" width="490" height="48" rx="6" fill="#f8fafc" stroke="#cbd5e1" />
                  <line x1="12" y1="16" x2="36" y2="16" stroke="#dc2626" strokeWidth="3" />
                  <text x="44" y="20" fontSize="11" fontWeight="bold" fill="#0f172a">
                    Acero Principal: {res.varPrincipal.nombre} @ {res.sPrincipal} cm ({params.dobleMalla ? "2 capas" : "1 capa"})
                  </text>

                  <circle cx="24" cy="34" r="3.5" fill="#1d4ed8" />
                  <text x="44" y="38" fontSize="11" fontWeight="bold" fill="#0f172a">
                    Acero Repartición: {res.varReparticion.nombre} @ {res.sReparticion} cm
                  </text>
                </g>
              )}
            </svg>
          </div>

          {/* Tarjetas de Verificación Estructural y Metrado */}
          {!res.error && (
            <>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 10,
                  padding: "10px 14px",
                  borderRadius: 8,
                  background: res.fallaCortanteOFlexion ? "#fef2f2" : "#f0fdf4",
                  border: `1px solid ${res.fallaCortanteOFlexion ? "#fecaca" : "#bbf7d0"}`,
                  color: res.fallaCortanteOFlexion ? "#991b1b" : "#166534",
                  fontSize: 13,
                  fontWeight: 600,
                }}
              >
                {res.fallaCortanteOFlexion ? (
                  <>
                    <AlertTriangle size={18} />
                    <span>Espesor insuficiente para el momento flector Mu = {res.muTonM.toFixed(2)} ton·m/m. Aumenta el espesor e.</span>
                  </>
                ) : (
                  <>
                    <ShieldCheck size={18} />
                    <span>
                      Sección verificada: As colocado ({res.asColocadoPrincipal.toFixed(2)} cm²/m) ≥ As requerido ({res.asFlexion.toFixed(2)} cm²/m)
                    </span>
                  </>
                )}
              </div>

              <div
                style={{
                  ...cardStyle,
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(175px, 1fr))",
                  gap: 12,
                }}
              >
                <MetricBox
                  label="Acero Principal"
                  value={`${res.varPrincipal.id}" @ ${res.sPrincipal} cm`}
                  sub={`As = ${res.asColocadoPrincipal.toFixed(2)} cm²/m`}
                />
                <MetricBox
                  label="Acero Repartición"
                  value={`${res.varReparticion.id}" @ ${res.sReparticion} cm`}
                  sub={`As = ${res.asColocadoReparticion.toFixed(2)} cm²/m`}
                />
                <MetricBox
                  label="Momento Último (Mu)"
                  value={`${res.muTonM.toFixed(3)} ton·m/m`}
                  sub={`Peralte d = ${res.dCm.toFixed(1)} cm`}
                />
                <MetricBox
                  label="Concreto / Acero"
                  value={`${res.areaConcretoM2.toFixed(2)} m³/m`}
                  sub={`${res.pesoTotalAceroKgM.toFixed(1)} kg/m (${res.cuantiaKgM3.toFixed(0)} kg/m³)`}
                />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function InputField({ label, name, value, step, onChange }) {
  return (
    <div>
      <label style={labelStyle}>{label}</label>
      <input type="number" name={name} value={value} step={step} onChange={onChange} style={inputStyle} />
    </div>
  );
}

function MetricBox({ label, value, sub }) {
  return (
    <div style={{ background: "#f8fafc", padding: 12, borderRadius: 8, border: "1px solid #e2e8f0" }}>
      <div style={{ fontSize: 12, color: "#64748b" }}>{label}</div>
      <div style={{ fontSize: 16, fontWeight: 700, color: "#0f172a", marginTop: 3 }}>{value}</div>
      {sub && <div style={{ fontSize: 11, color: "#475569", marginTop: 2 }}>{sub}</div>}
    </div>
  );
}

const labelStyle = { display: "block", fontSize: 12, marginBottom: 4, fontWeight: 600, color: "#334155" };

const inputStyle = {
  width: "100%",
  padding: "6px 8px",
  borderRadius: 6,
  border: "1px solid #cbd5e1",
  fontSize: 13,
  boxSizing: "border-box",
};

const cardStyle = {
  background: "#ffffff",
  border: "1px solid #e2e8f0",
  borderRadius: 10,
  padding: 16,
  boxShadow: "0 1px 2px rgba(0,0,0,0.04)",
};

function btnStyle(bg, color) {
  return {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    background: bg,
    color,
    border: "1px solid transparent",
    borderRadius: 8,
    padding: "8px 14px",
    fontSize: 13,
    fontWeight: 600,
    cursor: "pointer",
  };
}
