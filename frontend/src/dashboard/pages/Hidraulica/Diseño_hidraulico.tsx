import { useState, useMemo, useRef } from 'react';
import {
  FileDown,
  FileSpreadsheet,
  Image as ImageIcon,
  Calculator,
  Waves,
  Sliders,
  Info,
  CheckCircle2,
  AlertTriangle,
  RotateCcw,
} from 'lucide-react';

// Presets comunes de rugosidad de Manning (n)
const MATERIALES_MANNING = [
  { nombre: 'PVC / Acero liso', n: 0.011 },
  { nombre: 'Concreto frotachado / liso', n: 0.015 },
  { nombre: 'Concreto sin terminar', n: 0.017 },
  { nombre: 'Mampostería de piedra', n: 0.025 },
  { nombre: 'Canal en tierra limpia', n: 0.022 },
  { nombre: 'Canal natural con maleza', n: 0.035 },
];

// Carga dinámica de librerías externas ESM para PDF y Excel
const loadExternalScripts = async () => {
  const loadScript = (src) =>
    new Promise((resolve, reject) => {
      if (document.querySelector(`script[src="${src}"]`)) {
        resolve();
        return;
      }
      const script = document.createElement('script');
      script.src = src;
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });

  await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js');
  await loadScript('https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/3.8.2/jspdf.plugin.autotable.min.js');
  await loadScript('https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js');
};

// Solver numérico por bisección de alta precisión para ecuación de Manning
function resolverManning({ q, b, z, n, s }) {
  if (q <= 0 || n <= 0 || s <= 0 || (b <= 0 && z <= 0) || b < 0 || z < 0) {
    return null;
  }

  const area = (y) => (b + z * y) * y;
  const perimetro = (y) => b + 2 * y * Math.sqrt(1 + z * z);
  const f = (y) => {
    const a = area(y);
    const p = perimetro(y);
    if (p <= 0) return -q;
    const rh = a / p;
    return (1 / n) * a * Math.pow(rh, 2 / 3) * Math.sqrt(s) - q;
  };

  let low = 1e-7;
  let high = 1.0;
  let iterGuard = 0;

  while (f(high) < 0 && iterGuard < 60) {
    high *= 2.0;
    iterGuard++;
  }

  if (f(high) < 0) return null;

  for (let i = 0; i < 120; i++) {
    const mid = 0.5 * (low + high);
    const fMid = f(mid);
    if (Math.abs(fMid) < 1e-12 || high - low < 1e-12) {
      low = mid;
      high = mid;
      break;
    }
    if (fMid < 0) {
      low = mid;
    } else {
      high = mid;
    }
  }

  const y = 0.5 * (low + high);
  const A = area(y);
  const P = perimetro(y);
  const T = b + 2 * z * y;
  const Rh = A / P;
  const V = q / A;
  const yh = A / T; // Profundidad hidráulica
  const Fr = V / Math.sqrt(9.81 * yh);

  let regimen = 'Subcrítico';
  if (Math.abs(Fr - 1.0) < 0.02) {
    regimen = 'Crítico';
  } else if (Fr > 1.0) {
    regimen = 'Supercrítico';
  }

  return { y, A, P, T, Rh, V, Fr, regimen };
}

export default function diseño_hidraulico() {
  // Estados de entrada con valores iniciales técnicos
  const [inputs, setInputs] = useState({
    q: '5.0',
    b: '2.5',
    z: '1.5',
    n: '0.015',
    s: '0.001',
    hAuto: true,
    hManual: '1.60',
  });

  const [exportando, setExportando] = useState({ pdf: false, excel: false });
  const [notificacion, setNotificacion] = useState(null);
  const svgRef = useRef(null);

  const mostrarAviso = (tipo, texto) => {
    setNotificacion({ tipo, texto });
    setTimeout(() => setNotificacion(null), 4000);
  };

  // Valores numéricos parseados
  const valoresNum = useMemo(() => {
    return {
      q: parseFloat(inputs.q),
      b: parseFloat(inputs.b),
      z: parseFloat(inputs.z),
      n: parseFloat(inputs.n),
      s: parseFloat(inputs.s),
      hManual: parseFloat(inputs.hManual),
    };
  }, [inputs]);

  // Resultados hidráulicos en tiempo real
  const resultados = useMemo(() => {
    const res = resolverManning(valoresNum);
    if (!res) return null;

    // Altura total del canal H (automática: y * 1.35 o mínimo y + 0.30m)
    const hCalculado = Math.max(res.y * 1.35, res.y + 0.25);
    const H = inputs.hAuto
      ? hCalculado
      : !isNaN(valoresNum.hManual) && valoresNum.hManual > res.y
      ? valoresNum.hManual
      : hCalculado;

    const bordoLibre = H - res.y;
    const anchoSuperiorTotal = valoresNum.b + 2 * valoresNum.z * H;

    return {
      ...res,
      H,
      bordoLibre,
      anchoSuperiorTotal,
    };
  }, [valoresNum, inputs.hAuto]);

  const handleInputChange = (campo, valor) => {
    setInputs((prev) => ({ ...prev, [campo]: valor }));
  };

  const restaurarDefecto = () => {
    setInputs({
      q: '5.0',
      b: '2.5',
      z: '1.5',
      n: '0.015',
      s: '0.001',
      hAuto: true,
      hManual: '1.60',
    });
    mostrarAviso('info', 'Parámetros restaurados a valores iniciales.');
  };

  // Geometría escalada para el plano técnico SVG
  const geometriaSVG = useMemo(() => {
    const W = 760;
    const H_SVG = 440;
    const padLeft = 105;
    const padRight = 95;
    const padTop = 75;
    const padBottom = 85;

    if (!resultados) return null;

    const { b, z } = valoresNum;
    const { y, H, T, anchoSuperiorTotal } = resultados;

    const espesorPared = Math.max(0.15, Math.min(H * 0.14, 0.35));
    const anchoTotalExterior = anchoSuperiorTotal + 2 * espesorPared * (1 + z * 0.4);
    const altoTotalExterior = H + espesorPared;

    const areaDibujoW = W - padLeft - padRight;
    const areaDibujoH = H_SVG - padTop - padBottom;

    const escala = Math.min(
      areaDibujoW / Math.max(anchoTotalExterior, 0.5),
      areaDibujoH / Math.max(altoTotalExterior, 0.5)
    );

    const cx = W / 2;
    const yFondoCanal = H_SVG - padBottom - espesorPared * escala;
    const yCoronaCanal = yFondoCanal - H * escala;
    const ySuperficieAgua = yFondoCanal - y * escala;

    // Coordenadas interiores del canal
    const xBaseIzq = cx - (b / 2) * escala;
    const xBaseDer = cx + (b / 2) * escala;
    const xTopIzq = cx - (anchoSuperiorTotal / 2) * escala;
    const xTopDer = cx + (anchoSuperiorTotal / 2) * escala;

    // Coordenadas de lámina de agua
    const xAguaIzq = cx - (T / 2) * escala;
    const xAguaDer = cx + (T / 2) * escala;

    // Coordenadas exteriores del revestimiento (concreto/tierra)
    const wallPx = espesorPared * escala;
    const coronaExtra = Math.max(18, wallPx * 1.15);
    const xExtTopIzq = xTopIzq - coronaExtra;
    const xExtTopDer = xTopDer + coronaExtra;
    const xExtBaseIzq = xBaseIzq - wallPx * 0.85;
    const xExtBaseDer = xBaseDer + wallPx * 0.85;
    const yExtFondo = yFondoCanal + wallPx;

    return {
      W,
      H_SVG,
      cx,
      yFondoCanal,
      yCoronaCanal,
      ySuperficieAgua,
      xBaseIzq,
      xBaseDer,
      xTopIzq,
      xTopDer,
      xAguaIzq,
      xAguaDer,
      xExtTopIzq,
      xExtTopDer,
      xExtBaseIzq,
      xExtBaseDer,
      yExtFondo,
      escala,
    };
  }, [resultados, valoresNum]);

  // Descargar SVG directo
  const descargarSVG = () => {
    if (!svgRef.current) return;
    const serializer = new XMLSerializer();
    const source = serializer.serializeToString(svgRef.current);
    const blob = new Blob([source], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `canal_trapezoidal_Q${valoresNum.q}_b${valoresNum.b}.svg`;
    a.click();
    URL.revokeObjectURL(url);
    mostrarAviso('ok', 'Plano vectorial SVG descargado correctamente.');
  };

  // Convertir SVG a imagen PNG de alta resolución para incrustar en PDF
  const svgAPngDataUrl = () => {
    return new Promise((resolve, reject) => {
      if (!svgRef.current) return reject('No SVG');
      const serializer = new XMLSerializer();
      const svgString = serializer.serializeToString(svgRef.current);
      const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(svgBlob);

      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const scaleFactor = 2.5;
        canvas.width = 760 * scaleFactor;
        canvas.height = 440 * scaleFactor;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL('image/png'));
      };
      img.onerror = (e) => {
        URL.revokeObjectURL(url);
        reject(e);
      };
      img.src = url;
    });
  };

  // Exportar Memoria de Cálculo en PDF
  const descargarPDF = async () => {
    if (!resultados) return;
    setExportando((prev) => ({ ...prev, pdf: true }));
    try {
      await loadExternalScripts();
      const { jsPDF } = window.jspdf;
      const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
      const pngDataUrl = await svgAPngDataUrl();

      const fecha = new Date().toLocaleDateString('es-PE', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      });

      // Encabezado técnico
      doc.setFillColor(15, 23, 42); // slate-900
      doc.rect(0, 0, 210, 28, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(15);
      doc.text('MEMORIA DE CÁLCULO HIDRÁULICO', 14, 12);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      doc.setTextColor(148, 163, 184);
      doc.text('Diseño de Canal Trapezoidal — Ecuación de Manning', 14, 19);
      doc.text(`Fecha: ${fecha}`, 196, 19, { align: 'right' });

      // Sección 1: Parámetros de Entrada
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.text('1. Parámetros Geométricos e Hidráulicos de Entrada', 14, 38);

      doc.autoTable({
        startY: 41,
        head: [['Parámetro', 'Símbolo', 'Valor', 'Unidad']],
        body: [
          ['Caudal de diseño', 'Q', valoresNum.q.toFixed(4), 'm³/s'],
          ['Ancho de solera (base)', 'b', valoresNum.b.toFixed(4), 'm'],
          ['Talud lateral (H : 1V)', 'Z', valoresNum.z.toFixed(3), 'adim.'],
          ['Coeficiente de rugosidad de Manning', 'n', valoresNum.n.toFixed(4), 's/m^(1/3)'],
          ['Pendiente longitudinal del fondo', 'S', valoresNum.s.toFixed(6), 'm/m'],
          ['Altura total de caja del canal', 'H', resultados.H.toFixed(4), 'm'],
        ],
        theme: 'grid',
        headStyles: { fillColor: [2, 132, 199], textColor: 255, fontStyle: 'bold' },
        styles: { fontSize: 9.5, cellPadding: 2.5 },
        columnStyles: {
          1: { halign: 'center', fontStyle: 'bold' },
          2: { halign: 'right' },
          3: { halign: 'center' },
        },
      });

      // Sección 2: Resultados Hidráulicos
      const yPosTabla2 = doc.lastAutoTable.finalY + 8;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.text('2. Resultados del Flujo Uniforme (Manning)', 14, yPosTabla2);

      doc.autoTable({
        startY: yPosTabla2 + 3,
        head: [['Variable Calculada', 'Símbolo', 'Resultado', 'Unidad']],
        body: [
          ['Tirante normal de agua', 'y', resultados.y.toFixed(4), 'm'],
          ['Bordo libre disponible', 'BL', resultados.bordoLibre.toFixed(4), 'm'],
          ['Área hidráulica mojada', 'A', resultados.A.toFixed(4), 'm²'],
          ['Perímetro mojado', 'P', resultados.P.toFixed(4), 'm'],
          ['Espejo de agua (ancho superficial)', 'T', resultados.T.toFixed(4), 'm'],
          ['Radio hidráulico', 'Rh', resultados.Rh.toFixed(4), 'm'],
          ['Velocidad media del flujo', 'V', resultados.V.toFixed(4), 'm/s'],
          ['Número de Froude', 'Fr', resultados.Fr.toFixed(4), 'adim.'],
          ['Clasificación del régimen de flujo', '—', resultados.regimen.toUpperCase(), '—'],
        ],
        theme: 'grid',
        headStyles: { fillColor: [15, 118, 110], textColor: 255, fontStyle: 'bold' },
        styles: { fontSize: 9.5, cellPadding: 2.5 },
        columnStyles: {
          1: { halign: 'center', fontStyle: 'bold' },
          2: { halign: 'right', fontStyle: 'bold' },
          3: { halign: 'center' },
        },
      });

      // Sección 3: Plano de Sección Transversal
      const yPosPlano = doc.lastAutoTable.finalY + 8;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.text('3. Sección Transversal Acotada del Canal', 14, yPosPlano);

      doc.setDrawColor(203, 213, 225);
      doc.rect(14, yPosPlano + 3, 182, 102);
      doc.addImage(pngDataUrl, 'PNG', 16, yPosPlano + 4, 178, 100);

      // Pie de página
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(
        'Generado mediante Calculadora Hidráulica de Canales Trapezoidales (Ecuación de Manning: Q = (1/n)·A·Rh^(2/3)·S^(1/2))',
        105,
        290,
        { align: 'center' }
      );

      doc.save(`Memoria_Canal_Trapezoidal_Q${valoresNum.q}.pdf`);
      mostrarAviso('ok', 'Memoria de cálculo PDF generada y descargada.');
    } catch (err) {
      console.error(err);
      mostrarAviso('error', 'No se pudo generar el PDF. Verifica tu conexión a internet.');
    } finally {
      setExportando((prev) => ({ ...prev, pdf: false }));
    }
  };

  // Exportar Libro de Excel (.xlsx) con fórmulas reales de verificación
  const descargarExcel = async () => {
    if (!resultados) return;
    setExportando((prev) => ({ ...prev, excel: true }));
    try {
      await loadExternalScripts();
      const XLSX = window.XLSX;

      const wb = XLSX.utils.book_new();

      const rows = [
        ['MEMORIA DE DISEÑO HIDRÁULICO - CANAL TRAPEZOIDAL (ECUACIÓN DE MANNING)'],
        ['Fecha de emisión:', new Date().toLocaleDateString('es-PE')],
        [],
        ['1. PARÁMETROS DE ENTRADA', 'Símbolo', 'Valor', 'Unidad', 'Observación'],
        ['Caudal de diseño', 'Q', valoresNum.q, 'm³/s', 'Dato de ingreso'],
        ['Ancho de solera', 'b', valoresNum.b, 'm', 'Base inferior del canal'],
        ['Talud lateral (H:1V)', 'Z', valoresNum.z, 'adim.', 'Inclinación de paredes'],
        ['Rugosidad de Manning', 'n', valoresNum.n, 's/m^(1/3)', 'Coeficiente del revestimiento'],
        ['Pendiente longitudinal', 'S', valoresNum.s, 'm/m', 'Pendiente de fondo'],
        ['Altura total del canal', 'H', Number(resultados.H.toFixed(4)), 'm', 'Incluye bordo libre'],
        [],
        ['2. RESULTADOS HIDRÁULICOS (CON FÓRMULAS EXCEL)', 'Símbolo', 'Valor Calculado', 'Unidad', 'Fórmula Hidráulica'],
        ['Tirante normal', 'y', Number(resultados.y.toFixed(6)), 'm', 'Resuelto por método numérico'],
        ['Bordo libre', 'BL', { f: 'C10-C13' }, 'm', 'H - y'],
        ['Área hidráulica', 'A', { f: '(C6+C7*C13)*C13' }, 'm²', '(b + Z·y)·y'],
        ['Perímetro mojado', 'P', { f: 'C6+2*C13*SQRT(1+C7^2)' }, 'm', 'b + 2·y·√(1 + Z²)'],
        ['Espejo de agua', 'T', { f: 'C6+2*C7*C13' }, 'm', 'b + 2·Z·y'],
        ['Radio hidráulico', 'Rh', { f: 'C15/C16' }, 'm', 'A / P'],
        ['Caudal verificado (Manning)', 'Q_calc', { f: '(1/C8)*C15*(C18^(2/3))*SQRT(C9)' }, 'm³/s', '(1/n)·A·Rh^(2/3)·S^(1/2)'],
        ['Velocidad media', 'V', { f: 'C5/C15' }, 'm/s', 'Q / A'],
        ['Número de Froude', 'Fr', { f: 'C20/SQRT(9.81*(C15/C17))' }, 'adim.', 'V / √(g·(A/T))'],
        ['Régimen de flujo', '—', { f: 'IF(C21<0.98,"Subcrítico",IF(C21>1.02,"Supercrítico","Crítico"))' }, '—', 'Fr < 1 Subcrítico | Fr > 1 Supercrítico'],
      ];

      const ws = XLSX.utils.aoa_to_sheet(rows);

      // Anchos de columna cómodos
      ws['!cols'] = [
        { wch: 36 },
        { wch: 10 },
        { wch: 18 },
        { wch: 14 },
        { wch: 34 },
      ];

      XLSX.utils.book_append_sheet(wb, ws, 'Cálculo Manning');
      XLSX.writeFile(wb, `Canal_Trapezoidal_Manning_Q${valoresNum.q}.xlsx`);
      mostrarAviso('ok', 'Archivo Excel (.xlsx) descargado con fórmulas de verificación.');
    } catch (err) {
      console.error(err);
      mostrarAviso('error', 'No se pudo generar el Excel. Verifica tu conexión a internet.');
    } finally {
      setExportando((prev) => ({ ...prev, excel: false }));
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-800 font-sans">
      {/* Barra superior */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="bg-sky-600 text-white p-2.5 rounded-xl shadow-sm">
              <Waves className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-bold text-slate-900 leading-tight">
                Diseño Hidráulico de Canal Trapezoidal
              </h1>
              <p className="text-xs sm:text-sm text-slate-500">
                Flujo Uniforme mediante Ecuación de Manning • Plano SVG y Reportes
              </p>
            </div>
          </div>

          {/* Botones de exportación */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={descargarSVG}
              disabled={!resultados}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition cursor-pointer"
              title="Descargar dibujo vectorial SVG"
            >
              <ImageIcon className="w-4 h-4 text-sky-600" />
              <span>SVG</span>
            </button>

            <button
              onClick={descargarExcel}
              disabled={!resultados || exportando.excel}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg hover:bg-emerald-100 disabled:opacity-50 transition cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4 text-emerald-600" />
              <span>{exportando.excel ? 'Generando...' : 'Excel (.xlsx)'}</span>
            </button>

            <button
              onClick={descargarPDF}
              disabled={!resultados || exportando.pdf}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-sky-600 rounded-lg hover:bg-sky-700 shadow-sm disabled:opacity-50 transition cursor-pointer"
            >
              <FileDown className="w-4 h-4" />
              <span>{exportando.pdf ? 'Generando PDF...' : 'Descargar PDF'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Notificación flotante */}
      {notificacion && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-2.5 px-4 py-3 rounded-xl shadow-lg border bg-white text-sm font-medium animate-fade-in border-slate-200">
          {notificacion.tipo === 'error' ? (
            <AlertTriangle className="w-5 h-5 text-rose-500 shrink-0" />
          ) : (
            <CheckCircle2 className="w-5 h-5 text-emerald-500 shrink-0" />
          )}
          <span>{notificacion.texto}</span>
        </div>
      )}

      {/* Contenido Principal */}
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Columna Izquierda: Panel de Parámetros de Entrada */}
          <section className="lg:col-span-4 bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Sliders className="w-5 h-5 text-sky-600" />
                <h2 className="font-bold text-slate-900">Parámetros de Diseño</h2>
              </div>
              <button
                onClick={restaurarDefecto}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-sky-600 transition cursor-pointer"
                title="Restaurar valores por defecto"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                Reiniciar
              </button>
            </div>

            {/* Caudal Q */}
            <div className="space-y-1.5">
              <div className="flex justify-between text-sm">
                <label className="font-medium text-slate-700">Caudal de diseño (Q)</label>
                <span className="text-xs font-mono text-slate-500">m³/s</span>
              </div>
              <div className="flex items-center gap-3">
                <input
                  type="number"
                  step="0.1"
                  min="0.001"
                  value={inputs.q}
                  onChange={(e) => handleInputChange('q', e.target.value)}
                  className="w-28 px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500 focus:bg-white"
                />
                <input
                  type="range"
                  min="0.1"
                  max="50"
                  step="0.1"
                  value={isNaN(valoresNum.q) ? 5 : Math.min(50, Math.max(0.1, valoresNum.q))}
                  onChange={(e) => handleInputChange('q', e.target.value)}
                  className="w-full accent-sky-600 cursor-pointer"
                />
              </div>
            </div>

            {/* Ancho de solera b */}
            <div className="space-y-1.5">
              <div className="flex justify-between text-sm">
                <label className="font-medium text-slate-700">Ancho de solera (b)</label>
                <span className="text-xs font-mono text-slate-500">m</span>
              </div>
              <div className="flex items-center gap-3">
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={inputs.b}
                  onChange={(e) => handleInputChange('b', e.target.value)}
                  className="w-28 px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500 focus:bg-white"
                />
                <input
                  type="range"
                  min="0"
                  max="15"
                  step="0.1"
                  value={isNaN(valoresNum.b) ? 2.5 : Math.min(15, Math.max(0, valoresNum.b))}
                  onChange={(e) => handleInputChange('b', e.target.value)}
                  className="w-full accent-sky-600 cursor-pointer"
                />
              </div>
              <p className="text-[11px] text-slate-400">Usa b = 0 para simular una sección triangular.</p>
            </div>

            {/* Talud Z */}
            <div className="space-y-1.5">
              <div className="flex justify-between text-sm">
                <label className="font-medium text-slate-700">Talud lateral (Z : 1V)</label>
                <span className="text-xs font-mono text-slate-500">H : 1V</span>
              </div>
              <div className="flex items-center gap-3">
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={inputs.z}
                  onChange={(e) => handleInputChange('z', e.target.value)}
                  className="w-28 px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500 focus:bg-white"
                />
                <input
                  type="range"
                  min="0"
                  max="4"
                  step="0.1"
                  value={isNaN(valoresNum.z) ? 1.5 : Math.min(4, Math.max(0, valoresNum.z))}
                  onChange={(e) => handleInputChange('z', e.target.value)}
                  className="w-full accent-sky-600 cursor-pointer"
                />
              </div>
              <p className="text-[11px] text-slate-400">Usa Z = 0 para simular una sección rectangular.</p>
            </div>

            {/* Coeficiente de Manning n */}
            <div className="space-y-1.5">
              <div className="flex justify-between text-sm">
                <label className="font-medium text-slate-700">Rugosidad de Manning (n)</label>
                <span className="text-xs font-mono text-slate-500">s/m^(1/3)</span>
              </div>
              <input
                type="number"
                step="0.001"
                min="0.005"
                value={inputs.n}
                onChange={(e) => handleInputChange('n', e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500 focus:bg-white"
              />
              <select
                value={
                  MATERIALES_MANNING.some((m) => m.n === valoresNum.n) ? valoresNum.n : 'custom'
                }
                onChange={(e) => {
                  if (e.target.value !== 'custom') {
                    handleInputChange('n', e.target.value);
                  }
                }}
                className="w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-600 focus:outline-none focus:ring-2 focus:ring-sky-500"
              >
                <option value="custom" disabled>
                  Seleccionar material típico...
                </option>
                {MATERIALES_MANNING.map((mat) => (
                  <option key={mat.nombre} value={mat.n}>
                    {mat.nombre} (n = {mat.n})
                  </option>
                ))}
              </select>
            </div>

            {/* Pendiente S */}
            <div className="space-y-1.5">
              <div className="flex justify-between text-sm">
                <label className="font-medium text-slate-700">Pendiente longitudinal (S)</label>
                <span className="text-xs font-mono text-slate-500">m/m</span>
              </div>
              <input
                type="number"
                step="0.0001"
                min="0.00001"
                value={inputs.s}
                onChange={(e) => handleInputChange('s', e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500 focus:bg-white"
              />
            </div>

            {/* Altura total H / Bordo libre */}
            <div className="pt-2 border-t border-slate-100 space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-sm font-medium text-slate-700">Altura total del canal (H)</label>
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={inputs.hAuto}
                    onChange={(e) => handleInputChange('hAuto', e.target.checked)}
                    className="rounded text-sky-600 focus:ring-sky-500"
                  />
                  Auto (1.35·y)
                </label>
              </div>
              {!inputs.hAuto ? (
                <input
                  type="number"
                  step="0.05"
                  min={resultados ? (resultados.y + 0.05).toFixed(2) : '0.1'}
                  value={inputs.hManual}
                  onChange={(e) => handleInputChange('hManual', e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-500 focus:bg-white"
                />
              ) : (
                <div className="px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-600 flex justify-between">
                  <span>Altura calculada con bordo libre:</span>
                  <span className="font-mono font-semibold text-slate-900">
                    {resultados ? `${resultados.H.toFixed(3)} m` : '—'}
                  </span>
                </div>
              )}
            </div>
          </section>

          {/* Columna Derecha: Plano SVG y Resultados */}
          <div className="lg:col-span-8 space-y-6">
            {/* Tarjeta del Plano Vectorial SVG */}
            <section className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Calculator className="w-5 h-5 text-sky-600" />
                  <h2 className="font-bold text-slate-900">Sección Transversal Acotada (Escala Automática)</h2>
                </div>
                {resultados && (
                  <span
                    className={`px-3 py-1 rounded-full text-xs font-bold tracking-wide uppercase ${
                      resultados.regimen === 'Subcrítico'
                        ? 'bg-sky-100 text-sky-800 border border-sky-200'
                        : resultados.regimen === 'Crítico'
                        ? 'bg-amber-100 text-amber-800 border border-amber-200'
                        : 'bg-rose-100 text-rose-800 border border-rose-200'
                    }`}
                  >
                    Flujo {resultados.regimen} (Fr = {resultados.Fr.toFixed(3)})
                  </span>
                )}
              </div>

              <div className="p-4 bg-slate-50/60 flex justify-center items-center">
                {!resultados || !geometriaSVG ? (
                  <div className="py-16 text-center text-slate-500 space-y-2">
                    <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" />
                    <p className="font-medium">Ingresa valores positivos válidos para visualizar el canal.</p>
                    <p className="text-xs">Verifica que Q &gt; 0, n &gt; 0, S &gt; 0 y que b o Z sean mayores a 0.</p>
                  </div>
                ) : (
                  <svg
                    ref={svgRef}
                    viewBox={`0 0 ${geometriaSVG.W} ${geometriaSVG.H_SVG}`}
                    className="w-full h-auto max-h-[450px] bg-white rounded-xl border border-slate-200 shadow-inner"
                    xmlns="http://www.w3.org/2000/svg"
                  >
                    <defs>
                      {/* Gradiente de agua */}
                      <linearGradient id="aguaGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.65" />
                        <stop offset="100%" stopColor="#0284c7" stopOpacity="0.85" />
                      </linearGradient>

                      {/* Patrón de achurado técnico de concreto / terreno */}
                      <pattern
                        id="achuradoConcreto"
                        width="10"
                        height="10"
                        patternTransform="rotate(45 0 0)"
                        patternUnits="userSpaceOnUse"
                      >
                        <rect width="10" height="10" fill="#e2e8f0" />
                        <line x1="0" y1="0" x2="0" y2="10" stroke="#94a3b8" strokeWidth="1.5" />
                      </pattern>

                      {/* Marcadores de flecha para cotas */}
                      <marker
                        id="arrowStart"
                        markerWidth="8"
                        markerHeight="8"
                        refX="1"
                        refY="4"
                        orient="auto"
                      >
                        <path d="M8,1 L1,4 L8,7 Z" fill="#334155" />
                      </marker>
                      <marker
                        id="arrowEnd"
                        markerWidth="8"
                        markerHeight="8"
                        refX="7"
                        refY="4"
                        orient="auto"
                      >
                        <path d="M0,1 L7,4 L0,7 Z" fill="#334155" />
                      </marker>

                      <marker
                        id="arrowBlueStart"
                        markerWidth="8"
                        markerHeight="8"
                        refX="1"
                        refY="4"
                        orient="auto"
                      >
                        <path d="M8,1 L1,4 L8,7 Z" fill="#0369a1" />
                      </marker>
                      <marker
                        id="arrowBlueEnd"
                        markerWidth="8"
                        markerHeight="8"
                        refX="7"
                        refY="4"
                        orient="auto"
                      >
                        <path d="M0,1 L7,4 L0,7 Z" fill="#0369a1" />
                      </marker>
                    </defs>

                    {/* Cuadrícula de fondo sutil */}
                    <g stroke="#f1f5f9" strokeWidth="1">
                      {Array.from({ length: 15 }).map((_, idx) => (
                        <line key={`v-${idx}`} x1={idx * 55} y1="0" x2={idx * 55} y2={geometriaSVG.H_SVG} />
                      ))}
                      {Array.from({ length: 9 }).map((_, idx) => (
                        <line key={`h-${idx}`} x1="0" y1={idx * 55} x2={geometriaSVG.W} y2={idx * 55} />
                      ))}
                    </g>

                    {/* Título técnico dentro del plano */}
                    <text x="20" y="26" fontSize="12" fontWeight="bold" fill="#0f172a" fontFamily="sans-serif">
                      SECCIÓN TRANSVERSAL — CANAL TRAPEZOIDAL
                    </text>
                    <text x="20" y="42" fontSize="10.5" fill="#64748b" fontFamily="monospace">
                      Q = {valoresNum.q.toFixed(2)} m³/s | S = {valoresNum.s} m/m | n = {valoresNum.n}
                    </text>

                    {/* Cuerpo estructural del canal (revestimiento con achurado) */}
                    <polygon
                      points={`
                        ${geometriaSVG.xExtTopIzq},${geometriaSVG.yCoronaCanal}
                        ${geometriaSVG.xTopIzq},${geometriaSVG.yCoronaCanal}
                        ${geometriaSVG.xBaseIzq},${geometriaSVG.yFondoCanal}
                        ${geometriaSVG.xBaseDer},${geometriaSVG.yFondoCanal}
                        ${geometriaSVG.xTopDer},${geometriaSVG.yCoronaCanal}
                        ${geometriaSVG.xExtTopDer},${geometriaSVG.yCoronaCanal}
                        ${geometriaSVG.xExtBaseDer},${geometriaSVG.yExtFondo}
                        ${geometriaSVG.xExtBaseIzq},${geometriaSVG.yExtFondo}
                      `}
                      fill="url(#achuradoConcreto)"
                      stroke="#475569"
                      strokeWidth="2"
                      strokeLinejoin="round"
                    />

                    {/* Lámina de agua */}
                    <polygon
                      points={`
                        ${geometriaSVG.xAguaIzq},${geometriaSVG.ySuperficieAgua}
                        ${geometriaSVG.xAguaDer},${geometriaSVG.ySuperficieAgua}
                        ${geometriaSVG.xBaseDer},${geometriaSVG.yFondoCanal}
                        ${geometriaSVG.xBaseIzq},${geometriaSVG.yFondoCanal}
                      `}
                      fill="url(#aguaGrad)"
                    />

                    {/* Superficie libre del agua y símbolo de nivel */}
                    <line
                      x1={geometriaSVG.xAguaIzq}
                      y1={geometriaSVG.ySuperficieAgua}
                      x2={geometriaSVG.xAguaDer}
                      y2={geometriaSVG.ySuperficieAgua}
                      stroke="#0284c7"
                      strokeWidth="2.2"
                    />
                    {/* Triángulo invertido de nivel de agua */}
                    <polygon
                      points={`${geometriaSVG.cx - 6},${geometriaSVG.ySuperficieAgua - 8} ${geometriaSVG.cx + 6},${geometriaSVG.ySuperficieAgua - 8} ${geometriaSVG.cx},${geometriaSVG.ySuperficieAgua}`}
                      fill="#0284c7"
                    />
                    <line
                      x1={geometriaSVG.cx - 9}
                      y1={geometriaSVG.ySuperficieAgua + 4}
                      x2={geometriaSVG.cx + 9}
                      y2={geometriaSVG.ySuperficieAgua + 4}
                      stroke="#0369a1"
                      strokeWidth="1.2"
                    />
                    <line
                      x1={geometriaSVG.cx - 5}
                      y1={geometriaSVG.ySuperficieAgua + 8}
                      x2={geometriaSVG.cx + 5}
                      y2={geometriaSVG.ySuperficieAgua + 8}
                      stroke="#0369a1"
                      strokeWidth="1.2"
                    />

                    {/* Contorno interior nítido del canal */}
                    <polyline
                      points={`
                        ${geometriaSVG.xTopIzq},${geometriaSVG.yCoronaCanal}
                        ${geometriaSVG.xBaseIzq},${geometriaSVG.yFondoCanal}
                        ${geometriaSVG.xBaseDer},${geometriaSVG.yFondoCanal}
                        ${geometriaSVG.xTopDer},${geometriaSVG.yCoronaCanal}
                      `}
                      fill="none"
                      stroke="#1e293b"
                      strokeWidth="2.5"
                      strokeLinejoin="round"
                    />

                    {/* COTA 1: Espejo de agua (T) arriba */}
                    <g>
                      <line
                        x1={geometriaSVG.xAguaIzq}
                        y1={geometriaSVG.ySuperficieAgua}
                        x2={geometriaSVG.xAguaIzq}
                        y2={geometriaSVG.yCoronaCanal - 22}
                        stroke="#0284c7"
                        strokeWidth="1"
                        strokeDasharray="3,3"
                      />
                      <line
                        x1={geometriaSVG.xAguaDer}
                        y1={geometriaSVG.ySuperficieAgua}
                        x2={geometriaSVG.xAguaDer}
                        y2={geometriaSVG.yCoronaCanal - 22}
                        stroke="#0284c7"
                        strokeWidth="1"
                        strokeDasharray="3,3"
                      />
                      <line
                        x1={geometriaSVG.xAguaIzq + 3}
                        y1={geometriaSVG.yCoronaCanal - 16}
                        x2={geometriaSVG.xAguaDer - 3}
                        y2={geometriaSVG.yCoronaCanal - 16}
                        stroke="#0369a1"
                        strokeWidth="1.4"
                        markerStart="url(#arrowBlueStart)"
                        markerEnd="url(#arrowBlueEnd)"
                      />
                      <rect
                        x={geometriaSVG.cx - 46}
                        y={geometriaSVG.yCoronaCanal - 27}
                        width="92"
                        height="18"
                        rx="4"
                        fill="#f0f9ff"
                        stroke="#bae6fd"
                      />
                      <text
                        x={geometriaSVG.cx}
                        y={geometriaSVG.yCoronaCanal - 14}
                        textAnchor="middle"
                        fontSize="11"
                        fontWeight="bold"
                        fill="#0369a1"
                        fontFamily="monospace"
                      >
                        T = {resultados.T.toFixed(2)} m
                      </text>
                    </g>

                    {/* COTA 2: Ancho de solera (b) en la base */}
                    <g>
                      {valoresNum.b > 0 ? (
                        <>
                          <line
                            x1={geometriaSVG.xBaseIzq}
                            y1={geometriaSVG.yFondoCanal}
                            x2={geometriaSVG.xBaseIzq}
                            y2={geometriaSVG.yExtFondo + 28}
                            stroke="#64748b"
                            strokeWidth="1"
                            strokeDasharray="3,3"
                          />
                          <line
                            x1={geometriaSVG.xBaseDer}
                            y1={geometriaSVG.yFondoCanal}
                            x2={geometriaSVG.xBaseDer}
                            y2={geometriaSVG.yExtFondo + 28}
                            stroke="#64748b"
                            strokeWidth="1"
                            strokeDasharray="3,3"
                          />
                          <line
                            x1={geometriaSVG.xBaseIzq + 3}
                            y1={geometriaSVG.yExtFondo + 22}
                            x2={geometriaSVG.xBaseDer - 3}
                            y2={geometriaSVG.yExtFondo + 22}
                            stroke="#334155"
                            strokeWidth="1.4"
                            markerStart="url(#arrowStart)"
                            markerEnd="url(#arrowEnd)"
                          />
                          <rect
                            x={geometriaSVG.cx - 46}
                            y={geometriaSVG.yExtFondo + 12}
                            width="92"
                            height="18"
                            rx="4"
                            fill="#ffffff"
                            stroke="#cbd5e1"
                          />
                          <text
                            x={geometriaSVG.cx}
                            y={geometriaSVG.yExtFondo + 25}
                            textAnchor="middle"
                            fontSize="11"
                            fontWeight="bold"
                            fill="#0f172a"
                            fontFamily="monospace"
                          >
                            b = {valoresNum.b.toFixed(2)} m
                          </text>
                        </>
                      ) : (
                        <text
                          x={geometriaSVG.cx}
                          y={geometriaSVG.yExtFondo + 24}
                          textAnchor="middle"
                          fontSize="11"
                          fontWeight="bold"
                          fill="#475569"
                          fontFamily="monospace"
                        >
                          Vértice (b = 0.00 m)
                        </text>
                      )}
                    </g>

                    {/* COTA 3: Tirante normal (y) a la izquierda */}
                    <g>
                      {(() => {
                        const xCotaY = geometriaSVG.xExtTopIzq - 24;
                        return (
                          <>
                            <line
                              x1={geometriaSVG.xAguaIzq}
                              y1={geometriaSVG.ySuperficieAgua}
                              x2={xCotaY - 5}
                              y2={geometriaSVG.ySuperficieAgua}
                              stroke="#0284c7"
                              strokeWidth="1"
                              strokeDasharray="3,3"
                            />
                            <line
                              x1={geometriaSVG.xBaseIzq}
                              y1={geometriaSVG.yFondoCanal}
                              x2={xCotaY - 5}
                              y2={geometriaSVG.yFondoCanal}
                              stroke="#0284c7"
                              strokeWidth="1"
                              strokeDasharray="3,3"
                            />
                            <line
                              x1={xCotaY}
                              y1={geometriaSVG.ySuperficieAgua + 3}
                              x2={xCotaY}
                              y2={geometriaSVG.yFondoCanal - 3}
                              stroke="#0369a1"
                              strokeWidth="1.5"
                              markerStart="url(#arrowBlueStart)"
                              markerEnd="url(#arrowBlueEnd)"
                            />
                            <rect
                              x={xCotaY - 42}
                              y={(geometriaSVG.ySuperficieAgua + geometriaSVG.yFondoCanal) / 2 - 10}
                              width="84"
                              height="20"
                              rx="4"
                              fill="#f0f9ff"
                              stroke="#7dd3fc"
                            />
                            <text
                              x={xCotaY}
                              y={(geometriaSVG.ySuperficieAgua + geometriaSVG.yFondoCanal) / 2 + 4}
                              textAnchor="middle"
                              fontSize="11"
                              fontWeight="bold"
                              fill="#0369a1"
                              fontFamily="monospace"
                            >
                              y = {resultados.y.toFixed(2)}m
                            </text>
                          </>
                        );
                      })()}
                    </g>

                    {/* COTA 4: Altura total H a la derecha */}
                    <g>
                      {(() => {
                        const xCotaH = geometriaSVG.xExtTopDer + 24;
                        return (
                          <>
                            <line
                              x1={geometriaSVG.xExtTopDer}
                              y1={geometriaSVG.yCoronaCanal}
                              x2={xCotaH + 5}
                              y2={geometriaSVG.yCoronaCanal}
                              stroke="#64748b"
                              strokeWidth="1"
                              strokeDasharray="3,3"
                            />
                            <line
                              x1={geometriaSVG.xBaseDer}
                              y1={geometriaSVG.yFondoCanal}
                              x2={xCotaH + 5}
                              y2={geometriaSVG.yFondoCanal}
                              stroke="#64748b"
                              strokeWidth="1"
                              strokeDasharray="3,3"
                            />
                            <line
                              x1={xCotaH}
                              y1={geometriaSVG.yCoronaCanal + 3}
                              x2={xCotaH}
                              y2={geometriaSVG.yFondoCanal - 3}
                              stroke="#334155"
                              strokeWidth="1.5"
                              markerStart="url(#arrowStart)"
                              markerEnd="url(#arrowEnd)"
                            />
                            <rect
                              x={xCotaH - 40}
                              y={(geometriaSVG.yCoronaCanal + geometriaSVG.yFondoCanal) / 2 - 10}
                              width="80"
                              height="20"
                              rx="4"
                              fill="#ffffff"
                              stroke="#cbd5e1"
                            />
                            <text
                              x={xCotaH}
                              y={(geometriaSVG.yCoronaCanal + geometriaSVG.yFondoCanal) / 2 + 4}
                              textAnchor="middle"
                              fontSize="11"
                              fontWeight="bold"
                              fill="#1e293b"
                              fontFamily="monospace"
                            >
                              H = {resultados.H.toFixed(2)}m
                            </text>
                          </>
                        );
                      })()}
                    </g>

                    {/* TRIÁNGULO DE PENDIENTE DE TALUD (1 : Z) sobre pared derecha */}
                    {valoresNum.z > 0 && (
                      <g>
                        {(() => {
                          const midX = (geometriaSVG.xBaseDer + geometriaSVG.xTopDer) / 2;
                          const midY = (geometriaSVG.yFondoCanal + geometriaSVG.yCoronaCanal) / 2;
                          const triH = 26;
                          const triW = Math.min(48, Math.max(16, triH * valoresNum.z));

                          return (
                            <>
                              <polyline
                                points={`${midX - triW},${midY - triH} ${midX - triW},${midY} ${midX},${midY}`}
                                fill="none"
                                stroke="#0f172a"
                                strokeWidth="1.4"
                              />
                              <text
                                x={midX - triW - 5}
                                y={midY - triH / 2 + 4}
                                textAnchor="end"
                                fontSize="10.5"
                                fontWeight="bold"
                                fill="#0f172a"
                                fontFamily="monospace"
                              >
                                1
                              </text>
                              <text
                                x={midX - triW / 2}
                                y={midY + 13}
                                textAnchor="middle"
                                fontSize="10.5"
                                fontWeight="bold"
                                fill="#0f172a"
                                fontFamily="monospace"
                              >
                                Z={valoresNum.z}
                              </text>
                            </>
                          );
                        })()}
                      </g>
                    )}
                  </svg>
                )}
              </div>
            </section>

            {/* Tarjeta de Resultados Hidráulicos Numéricos */}
            {resultados && (
              <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="font-bold text-slate-900">Resultados Hidráulicos</h2>
                  <span className="text-xs text-slate-500 font-mono">
                    Bordo libre: {resultados.bordoLibre.toFixed(3)} m
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                  <div className="p-3.5 rounded-xl bg-sky-50 border border-sky-200">
                    <span className="text-xs font-semibold text-sky-700 block">Tirante normal (y)</span>
                    <span className="text-xl font-bold font-mono text-sky-950 mt-1 block">
                      {resultados.y.toFixed(4)} <span className="text-xs font-normal">m</span>
                    </span>
                  </div>

                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-xs font-medium text-slate-500 block">Área hidráulica (A)</span>
                    <span className="text-lg font-bold font-mono text-slate-900 mt-1 block">
                      {resultados.A.toFixed(4)} <span className="text-xs font-normal">m²</span>
                    </span>
                  </div>

                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-xs font-medium text-slate-500 block">Perímetro mojado (P)</span>
                    <span className="text-lg font-bold font-mono text-slate-900 mt-1 block">
                      {resultados.P.toFixed(4)} <span className="text-xs font-normal">m</span>
                    </span>
                  </div>

                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-xs font-medium text-slate-500 block">Espejo de agua (T)</span>
                    <span className="text-lg font-bold font-mono text-slate-900 mt-1 block">
                      {resultados.T.toFixed(4)} <span className="text-xs font-normal">m</span>
                    </span>
                  </div>

                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-xs font-medium text-slate-500 block">Radio hidráulico (Rh)</span>
                    <span className="text-lg font-bold font-mono text-slate-900 mt-1 block">
                      {resultados.Rh.toFixed(4)} <span className="text-xs font-normal">m</span>
                    </span>
                  </div>

                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-xs font-medium text-slate-500 block">Velocidad media (V)</span>
                    <span className="text-lg font-bold font-mono text-slate-900 mt-1 block">
                      {resultados.V.toFixed(4)} <span className="text-xs font-normal">m/s</span>
                    </span>
                  </div>

                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-xs font-medium text-slate-500 block">Número de Froude (Fr)</span>
                    <span className="text-lg font-bold font-mono text-slate-900 mt-1 block">
                      {resultados.Fr.toFixed(4)}
                    </span>
                  </div>

                  <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-xs font-medium text-slate-500 block">Ancho coronación</span>
                    <span className="text-lg font-bold font-mono text-slate-900 mt-1 block">
                      {resultados.anchoSuperiorTotal.toFixed(3)} <span className="text-xs font-normal">m</span>
                    </span>
                  </div>
                </div>

                {/* Nota técnica con ecuaciones */}
                <div className="mt-4 pt-3 border-t border-slate-100 flex items-start gap-2 text-xs text-slate-500">
                  <Info className="w-4 h-4 text-sky-600 shrink-0 mt-0.5" />
                  <p>
                    Ecuación de Manning: <span className="font-mono text-slate-700">Q = (1/n) · A · Rh^(2/3) · S^(1/2)</span>.
                    El tirante normal se resuelve numéricamente mediante bisección con tolerancia de{' '}
                    <span className="font-mono text-slate-700">10⁻¹² m</span>.
                  </p>
                </div>
              </section>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
