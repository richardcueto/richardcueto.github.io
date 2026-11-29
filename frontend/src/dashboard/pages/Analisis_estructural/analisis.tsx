import React, { useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import { jsPDF } from "jspdf";
import {
  FileSpreadsheet,
  FileText,
  Download,
  Play,
  Plus,
  Trash2,
  Building2,
  Activity,
} from "lucide-react";

// ============================================================================
// MOTOR DE ELEMENTOS FINITOS (FEM 2D - PÓRTICOS PLANOS 3 GDL/NUDO)
// Unidades internas de cálculo: ton, m, ton/m2, m2, m4
// ============================================================================

function resolverSistemaLineal(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);

  for (let k = 0; k < n; k++) {
    // Pivoteo parcial
    let maxRow = k;
    let maxVal = Math.abs(M[k][k]);
    for (let i = k + 1; i < n; i++) {
      if (Math.abs(M[i][k]) > maxVal) {
        maxVal = Math.abs(M[i][k]);
        maxRow = i;
      }
    }
    if (maxVal < 1e-12) return null; // Estructura inestable / mecanismo

    [M[k], M[maxRow]] = [M[maxRow], M[k]];

    for (let i = k + 1; i < n; i++) {
      const factor = M[i][k] / M[k][k];
      for (let j = k; j <= n; j++) {
        M[i][j] -= factor * M[k][j];
      }
    }
  }

  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = M[i][n];
    for (let j = i + 1; j < n; j++) {
      sum -= M[i][j] * x[j];
    }
    x[i] = sum / M[i][i];
  }
  return x;
}

function ejecutarAnalisisFEM(nodos, barras, secciones, materiales) {
  if (nodos.length < 2 || barras.length < 1) {
    return { error: "Define al menos 2 nudos y 1 elemento estructural." };
  }

  const nodeMap = new Map();
  nodos.forEach((n, idx) => nodeMap.set(n.id, idx));

  const nDof = nodos.length * 3;
  const K = Array.from({ length: nDof }, () => new Array(nDof).fill(0));
  const F = new Array(nDof).fill(0);

  // Cargas nodales aplicadas
  nodos.forEach((n, idx) => {
    F[idx * 3 + 0] += Number(n.fx) || 0;
    F[idx * 3 + 1] += Number(n.fy) || 0;
    F[idx * 3 + 2] += Number(n.mz) || 0;
  });

  const datosBarras = [];

  for (const b of barras) {
    const idxI = nodeMap.get(b.ni);
    const idxJ = nodeMap.get(b.nj);
    if (idxI === undefined || idxJ === undefined || idxI === idxJ) {
      return { error: `La barra ${b.id} tiene nudos inválidos.` };
    }

    const nI = nodos[idxI];
    const nJ = nodos[idxJ];
    const dx = Number(nJ.x) - Number(nI.x);
    const dy = Number(nJ.y) - Number(nI.y);
    const L = Math.hypot(dx, dy);
    if (L <= 1e-6) return { error: `La barra ${b.id} tiene longitud cero.` };

    const sec = secciones.find((s) => s.id === b.secId) || secciones[0];
    const mat = materiales.find((m) => m.id === b.matId) || materiales[0];

    // Convertir b(cm), h(cm) -> A(m2), I(m4); E(kg/cm2) -> E(ton/m2) (* 10)
    const bM = Number(sec.b) / 100;
    const hM = Number(sec.h) / 100;
    const A = bM * hM;
    const I = (bM * Math.pow(hM, 3)) / 12;
    const E = Number(mat.E) * 10; // 1 kg/cm2 = 10 ton/m2

    const c = dx / L;
    const s = dy / L;

    const k1 = (E * A) / L;
    const k2 = (12 * E * I) / Math.pow(L, 3);
    const k3 = (6 * E * I) / Math.pow(L, 2);
    const k4 = (4 * E * I) / L;
    const k5 = (2 * E * I) / L;

    // Matriz de rigidez local 6x6
    const kLoc = [
      [k1, 0, 0, -k1, 0, 0],
      [0, k2, k3, 0, -k2, k3],
      [0, k3, k4, 0, -k3, k5],
      [-k1, 0, 0, k1, 0, 0],
      [0, -k2, -k3, 0, k2, -k3],
      [0, k3, k5, 0, -k3, k4],
    ];

    // Matriz de transformación T 6x6
    const T = [
      [c, s, 0, 0, 0, 0],
      [-s, c, 0, 0, 0, 0],
      [0, 0, 1, 0, 0, 0],
      [0, 0, 0, c, s, 0],
      [0, 0, 0, -s, c, 0],
      [0, 0, 0, 0, 0, 1],
    ];

    // K_glob = T^T * kLoc * T
    const tmp = Array.from({ length: 6 }, () => new Array(6).fill(0));
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 6; j++) {
        for (let m = 0; m < 6; m++) {
          tmp[i][j] += T[m][i] * kLoc[m][j];
        }
      }
    }
    const kGlob = Array.from({ length: 6 }, () => new Array(6).fill(0));
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 6; j++) {
        for (let m = 0; m < 6; m++) {
          kGlob[i][j] += tmp[i][m] * T[m][j];
        }
      }
    }

    const dofs = [idxI * 3, idxI * 3 + 1, idxI * 3 + 2, idxJ * 3, idxJ * 3 + 1, idxJ * 3 + 2];

    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 6; j++) {
        K[dofs[i]][dofs[j]] += kGlob[i][j];
      }
    }

    // Carga distribuida perpendicular al eje local (w en ton/m, negativo = gravedad hacia abajo)
    // También incluimos peso propio opcional si gamma > 0 en dirección global Y
    const wGravGlobal = (Number(b.w) || 0) - (b.incluirPP ? A * Number(mat.gamma) : 0);
    // Proyección de carga global vertical wGravGlobal al eje local de la barra:
    // w_axial = wGravGlobal * sin(alpha), w_perp = wGravGlobal * cos(alpha)
    const wAxialLoc = wGravGlobal * s;
    const wPerpLoc = wGravGlobal * c;

    // Fuerzas de empotramiento perfecto (FEF) en coordenadas locales (acciones sobre el nudo)
    const fefLoc = [
      (wAxialLoc * L) / 2,
      (wPerpLoc * L) / 2,
      (wPerpLoc * L * L) / 12,
      (wAxialLoc * L) / 2,
      (wPerpLoc * L) / 2,
      -(wPerpLoc * L * L) / 12,
    ];

    // Transformar FEF al sistema global: F_glob = T^T * fefLoc
    for (let i = 0; i < 6; i++) {
      let fg = 0;
      for (let m = 0; m < 6; m++) {
        fg += T[m][i] * fefLoc[m];
      }
      F[dofs[i]] += fg;
    }

    datosBarras.push({
      b,
      idxI,
      idxJ,
      L,
      c,
      s,
      kLoc,
      T,
      dofs,
      wPerpLoc,
      wAxialLoc,
      fefLoc,
      sec,
      mat,
    });
  }

  // Guardar copia de K y F antes de aplicar apoyos para calcular reacciones
  const KOrig = K.map((r) => [...r]);
  const FOrig = [...F];

  // Aplicar condiciones de contorno (apoyos)
  const dofRestringido = new Array(nDof).fill(false);
  nodos.forEach((n, idx) => {
    if (n.apoyo === "empotrado") {
      dofRestringido[idx * 3] = true;
      dofRestringido[idx * 3 + 1] = true;
      dofRestringido[idx * 3 + 2] = true;
    } else if (n.apoyo === "articulado") {
      dofRestringido[idx * 3] = true;
      dofRestringido[idx * 3 + 1] = true;
    } else if (n.apoyo === "movil") {
      dofRestringido[idx * 3 + 1] = true;
    }
  });

  for (let i = 0; i < nDof; i++) {
    if (dofRestringido[i]) {
      for (let j = 0; j < nDof; j++) {
        K[i][j] = 0;
        K[j][i] = 0;
      }
      K[i][i] = 1;
      F[i] = 0;
    }
  }

  const U = resolverSistemaLineal(K, F);
  if (!U) {
    return { error: "Estructura inestable o hipostática (matriz singular). Revisa los apoyos y conectividad." };
  }

  // Calcular reacciones en los apoyos: R = KOrig * U - FOrig
  const reacciones = nodos.map((n, idx) => {
    const r = [0, 0, 0];
    for (let k = 0; k < 3; k++) {
      const dof = idx * 3 + k;
      if (dofRestringido[dof]) {
        let ku = 0;
        for (let j = 0; j < nDof; j++) {
          ku += KOrig[dof][j] * U[j];
        }
        r[k] = ku - FOrig[dof];
      }
    }
    return {
      nodoId: n.id,
      apoyo: n.apoyo,
      rx: r[0],
      ry: r[1],
      mz: r[2],
    };
  });

  // Recuperar fuerzas internas en cada barra: f_int = kLoc * (T * u_glob) - fefLoc
  const resultadosBarras = datosBarras.map((db) => {
    const uGlob = db.dofs.map((d) => U[d]);
    const uLoc = new Array(6).fill(0);
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 6; j++) {
        uLoc[i] += db.T[i][j] * uGlob[j];
      }
    }

    const fInt = new Array(6).fill(0);
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 6; j++) {
        fInt[i] += db.kLoc[i][j] * uLoc[j];
      }
      fInt[i] -= db.fefLoc[i];
    }

    // Convención de diseño estructural:
    // N_i = -fInt[0] (compresión negativa, tracción positiva)
    // V_i = fInt[1], V_j = -fInt[4]
    // M_i = -fInt[2], M_j = fInt[5] (momento flector que tracciona fibra inferior = positivo)
    const ni = -fInt[0];
    const nj = fInt[3];
    const vi = fInt[1];
    const vj = -fInt[4];
    const mi = -fInt[2];
    const mj = fInt[5];

    // Muestrear 21 puntos a lo largo de la barra para diagramas curvos exactos (con wPerpLoc)
    const puntos = [];
    const nPts = 20;
    for (let step = 0; step <= nPts; step++) {
      const x = (step / nPts) * db.L;
      const vx = vi + db.wPerpLoc * x;
      const mx = mi + vi * x + 0.5 * db.wPerpLoc * x * x;
      const nx = ni + db.wAxialLoc * x;
      puntos.push({ x, t: step / nPts, v: vx, m: mx, n: nx });
    }

    const mMax = Math.max(...puntos.map((p) => p.m));
    const mMin = Math.min(...puntos.map((p) => p.m));
    const vMaxAbs = Math.max(...puntos.map((p) => Math.abs(p.v)));
    const nMaxAbs = Math.max(...puntos.map((p) => Math.abs(p.n)));

    return {
      id: db.b.id,
      ni: db.b.ni,
      nj: db.b.nj,
      L: db.L,
      secNombre: db.sec.nombre,
      axialI: ni,
      axialJ: nj,
      cortanteI: vi,
      cortanteJ: vj,
      momentoI: mi,
      momentoJ: mj,
      mMax,
      mMin,
      vMaxAbs,
      nMaxAbs,
      puntos,
    };
  });

  const desplazamientos = nodos.map((n, idx) => ({
    id: n.id,
    ux: U[idx * 3],
    uy: U[idx * 3 + 1],
    rz: U[idx * 3 + 2],
  }));

  return {
    desplazamientos,
    reacciones: reacciones.filter((r) => r.apoyo !== "libre"),
    resultadosBarras,
  };
}

// ============================================================================
// PRESETS DE MODELOS ESTRUCTURALES TIPO ETABS
// ============================================================================

const PRESET_PORTICO_2PISOS = {
  nombre: "Pórtico 2 Niveles + Sismo Lateral",
  nodos: [
    { id: "N1", x: 0, y: 0, apoyo: "empotrado", fx: 0, fy: 0, mz: 0 },
    { id: "N2", x: 5, y: 0, apoyo: "empotrado", fx: 0, fy: 0, mz: 0 },
    { id: "N3", x: 10, y: 0, apoyo: "empotrado", fx: 0, fy: 0, mz: 0 },
    { id: "N4", x: 0, y: 3.5, apoyo: "libre", fx: 4.5, fy: 0, mz: 0 },
    { id: "N5", x: 5, y: 3.5, apoyo: "libre", fx: 0, fy: 0, mz: 0 },
    { id: "N6", x: 10, y: 3.5, apoyo: "libre", fx: 0, fy: 0, mz: 0 },
    { id: "N7", x: 0, y: 6.7, apoyo: "libre", fx: 7.5, fy: 0, mz: 0 },
    { id: "N8", x: 5, y: 6.7, apoyo: "libre", fx: 0, fy: 0, mz: 0 },
    { id: "N9", x: 10, y: 6.7, apoyo: "libre", fx: 0, fy: 0, mz: 0 },
  ],
  barras: [
    { id: "C1", ni: "N1", nj: "N4", secId: "COL40x40", matId: "CONC210", w: 0, incluirPP: true },
    { id: "C2", ni: "N2", nj: "N5", secId: "COL40x40", matId: "CONC210", w: 0, incluirPP: true },
    { id: "C3", ni: "N3", nj: "N6", secId: "COL40x40", matId: "CONC210", w: 0, incluirPP: true },
    { id: "C4", ni: "N4", nj: "N7", secId: "COL40x40", matId: "CONC210", w: 0, incluirPP: true },
    { id: "C5", ni: "N5", nj: "N8", secId: "COL40x40", matId: "CONC210", w: 0, incluirPP: true },
    { id: "C6", ni: "N6", nj: "N9", secId: "COL40x40", matId: "CONC210", w: 0, incluirPP: true },
    { id: "V1", ni: "N4", nj: "N5", secId: "VIG30x55", matId: "CONC210", w: -3.2, incluirPP: true },
    { id: "V2", ni: "N5", nj: "N6", secId: "VIG30x55", matId: "CONC210", w: -3.2, incluirPP: true },
    { id: "V3", ni: "N7", nj: "N8", secId: "VIG30x50", matId: "CONC210", w: -2.4, incluirPP: true },
    { id: "V4", ni: "N8", nj: "N9", secId: "VIG30x50", matId: "CONC210", w: -2.4, incluirPP: true },
  ],
};

const PRESET_VIGA_CONTINUA = {
  nombre: "Viga Continua 3 Tramos",
  nodos: [
    { id: "N1", x: 0, y: 0, apoyo: "articulado", fx: 0, fy: 0, mz: 0 },
    { id: "N2", x: 4.5, y: 0, apoyo: "movil", fx: 0, fy: 0, mz: 0 },
    { id: "N3", x: 9.5, y: 0, apoyo: "movil", fx: 0, fy: 0, mz: 0 },
    { id: "N4", x: 13.5, y: 0, apoyo: "movil", fx: 0, fy: 0, mz: 0 },
  ],
  barras: [
    { id: "V1", ni: "N1", nj: "N2", secId: "VIG30x55", matId: "CONC210", w: -3.5, incluirPP: true },
    { id: "V2", ni: "N2", nj: "N3", secId: "VIG30x55", matId: "CONC210", w: -4.2, incluirPP: true },
    { id: "V3", ni: "N3", nj: "N4", secId: "VIG30x50", matId: "CONC210", w: -3.0, incluirPP: true },
  ],
};

// ============================================================================
// COMPONENTE PRINCIPAL
// ============================================================================

export default function Analisis_estructural() {
  const [materiales, setMateriales] = useState([
    { id: "CONC210", nombre: "Concreto f'c=210", E: 217370, gamma: 2.4 },
    { id: "CONC280", nombre: "Concreto f'c=280", E: 250998, gamma: 2.4 },
    { id: "ACERO_A36", nombre: "Acero A36", E: 2000000, gamma: 7.85 },
  ]);

  const [secciones, setSecciones] = useState([
    { id: "COL40x40", nombre: "Columna 40x40", b: 40, h: 40 },
    { id: "VIG30x55", nombre: "Viga 30x55", b: 30, h: 55 },
    { id: "VIG30x50", nombre: "Viga 30x50", b: 30, h: 50 },
  ]);

  const [nodos, setNodos] = useState(PRESET_PORTICO_2PISOS.nodos);
  const [barras, setBarras] = useState(PRESET_PORTICO_2PISOS.barras);

  const [tabEditor, setTabEditor] = useState("nodos"); // 'nodos' | 'barras' | 'secciones'
  const [vistaDiagrama, setVistaDiagrama] = useState("momento"); // 'deformada' | 'momento' | 'cortante' | 'axial'
  const [escalaDiagrama, setEscalaDiagrama] = useState(1.0);
  const [mostrarEtiquetas, setMostrarEtiquetas] = useState(true);

  const svgRef = useRef(null);

  const analisis = useMemo(
    () => ejecutarAnalisisFEM(nodos, barras, secciones, materiales),
    [nodos, barras, secciones, materiales]
  );

  // Manipulación de Nudos
  const updateNodo = (idx, field, val) => {
    setNodos((prev) =>
      prev.map((n, i) =>
        i === idx ? { ...n, [field]: field === "id" || field === "apoyo" ? val : Number(val) } : n
      )
    );
  };

  const addNodo = () => {
    const nextNum = nodos.length + 1;
    setNodos((prev) => [
      ...prev,
      { id: `N${nextNum}`, x: 0, y: 0, apoyo: "libre", fx: 0, fy: 0, mz: 0 },
    ]);
  };

  const removeNodo = (idx) => {
    if (nodos.length <= 2) return;
    const idElim = nodos[idx].id;
    setNodos((prev) => prev.filter((_, i) => i !== idx));
    setBarras((prev) => prev.filter((b) => b.ni !== idElim && b.nj !== idElim));
  };

  // Manipulación de Barras
  const updateBarra = (idx, field, val) => {
    setBarras((prev) =>
      prev.map((b, i) =>
        i === idx
          ? {
              ...b,
              [field]:
                field === "incluirPP"
                  ? Boolean(val)
                  : ["id", "ni", "nj", "secId", "matId"].includes(field)
                  ? val
                  : Number(val),
            }
          : b
      )
    );
  };

  const addBarra = () => {
    if (nodos.length < 2) return;
    const nextNum = barras.length + 1;
    setBarras((prev) => [
      ...prev,
      {
        id: `B${nextNum}`,
        ni: nodos[0].id,
        nj: nodos[1].id,
        secId: secciones[0].id,
        matId: materiales[0].id,
        w: 0,
        incluirPP: true,
      },
    ]);
  };

  const removeBarra = (idx) => {
    if (barras.length <= 1) return;
    setBarras((prev) => prev.filter((_, i) => i !== idx));
  };

  // Manipulación de Secciones
  const updateSeccion = (idx, field, val) => {
    setSecciones((prev) =>
      prev.map((s, i) => (i === idx ? { ...s, [field]: field === "nombre" ? val : Number(val) } : s))
    );
  };

  // Exportar Excel (.xlsx)
  const exportarExcel = () => {
    if (analisis.error) return;
    const wb = XLSX.utils.book_new();

    // Hoja 1: Desplazamientos Nodales
    const rowsDesp = [
      ["NUDO", "Ux (mm)", "Uy (mm)", "Rz (mrad)"],
      ...analisis.desplazamientos.map((d) => [
        d.id,
        Number((d.ux * 1000).toFixed(3)),
        Number((d.uy * 1000).toFixed(3)),
        Number((d.rz * 1000).toFixed(3)),
      ]),
    ];
    const wsDesp = XLSX.utils.aoa_to_sheet(rowsDesp);
    XLSX.utils.book_append_sheet(wb, wsDesp, "Desplazamientos");

    // Hoja 2: Reacciones en Apoyos
    const rowsReac = [
      ["NUDO", "TIPO APOYO", "Rx (ton)", "Ry (ton)", "Mz (ton·m)"],
      ...analisis.reacciones.map((r) => [
        r.nodoId,
        r.apoyo,
        Number(r.rx.toFixed(3)),
        Number(r.ry.toFixed(3)),
        Number(r.mz.toFixed(3)),
      ]),
    ];
    const wsReac = XLSX.utils.aoa_to_sheet(rowsReac);
    XLSX.utils.book_append_sheet(wb, wsReac, "Reacciones");

    // Hoja 3: Fuerzas Internas en Elementos
    const rowsBarras = [
      [
        "BARRA",
        "NUDO I",
        "NUDO J",
        "SECCIÓN",
        "L (m)",
        "Axial N_i (ton)",
        "Cortante V_i (ton)",
        "Cortante V_j (ton)",
        "Momento M_i (ton·m)",
        "Momento M_j (ton·m)",
        "M_max+ (ton·m)",
        "M_min- (ton·m)",
      ],
      ...analisis.resultadosBarras.map((b) => [
        b.id,
        b.ni,
        b.nj,
        b.secNombre,
        Number(b.L.toFixed(2)),
        Number(b.axialI.toFixed(3)),
        Number(b.cortanteI.toFixed(3)),
        Number(b.cortanteJ.toFixed(3)),
        Number(b.momentoI.toFixed(3)),
        Number(b.momentoJ.toFixed(3)),
        Number(b.mMax.toFixed(3)),
        Number(b.mMin.toFixed(3)),
      ]),
    ];
    const wsBarras = XLSX.utils.aoa_to_sheet(rowsBarras);
    XLSX.utils.book_append_sheet(wb, wsBarras, "Fuerzas Internas");

    XLSX.writeFile(wb, "analisis_estructural_FEM.xlsx");
  };

  // Exportar SVG
  const exportarSVG = () => {
    if (!svgRef.current) return;
    const svgString = new XMLSerializer().serializeToString(svgRef.current);
    const blob = new Blob([svgString], { type: "image/svg+xml;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `diagrama_FEM_${vistaDiagrama}.svg`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Exportar PDF
  const exportarPDF = () => {
    if (analisis.error || !svgRef.current) return;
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
      pdf.text(`Reporte de Análisis Estructural FEM 2D — Diagrama: ${vistaDiagrama.toUpperCase()}`, 14, 16);

      pdf.addImage(imgData, "PNG", 12, 22, 186, 117);

      let yPos = 148;
      pdf.setFontSize(11);
      pdf.text("Reacciones en Apoyos:", 14, yPos);
      yPos += 6;
      pdf.setFontSize(9.5);

      analisis.reacciones.forEach((r) => {
        pdf.text(
          `• Nudo ${r.nodoId} (${r.apoyo}): Rx = ${r.rx.toFixed(2)} t | Ry = ${r.ry.toFixed(2)} t | Mz = ${r.mz.toFixed(2)} t·m`,
          14,
          yPos
        );
        yPos += 5.5;
      });

      yPos += 4;
      pdf.setFontSize(11);
      pdf.text("Envolvente de Esfuerzos Internos por Barra:", 14, yPos);
      yPos += 6;
      pdf.setFontSize(9);

      analisis.resultadosBarras.slice(0, 14).forEach((b) => {
        pdf.text(
          `• ${b.id} (${b.ni}->${b.nj}, ${b.secNombre}): N = ${b.axialI.toFixed(2)} t | V_max = ${b.vMaxAbs.toFixed(2)} t | M_i = ${b.momentoI.toFixed(2)} t·m | M_j = ${b.momentoJ.toFixed(2)} t·m`,
          14,
          yPos
        );
        yPos += 5.2;
      });

      pdf.save(`reporte_FEM_${vistaDiagrama}.pdf`);
    };
    img.src = url;
  };

  return (
    <div className="min-h-screen bg-slate-100 text-slate-900 p-4 md:p-6 font-sans">
      <div className="max-w-7xl mx-auto">
        {/* Cabecera estilo Software Estructural */}
        <header className="bg-slate-900 text-white rounded-xl p-4 md:p-5 shadow-md flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <div className="flex items-center gap-2.5">
              <Building2 className="w-6 h-6 text-sky-400" />
              <h1 className="text-xl md:text-2xl font-bold tracking-tight">
                StructFEM 2D — Análisis Matricial de Pórticos
              </h1>
              <span className="px-2 py-0.5 text-xs font-semibold bg-sky-500/20 text-sky-300 border border-sky-400/30 rounded">
                3 GDL/Nudo
              </span>
            </div>
            <p className="text-xs md:text-sm text-slate-300 mt-1">
              Solver de rigidez directa (K·U = F) con fuerzas de empotramiento perfecto, diagramas M/V/N y exportación CAD/Excel/PDF
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => {
                setNodos(PRESET_PORTICO_2PISOS.nodos);
                setBarras(PRESET_PORTICO_2PISOS.barras);
              }}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 cursor-pointer"
            >
              Preset: Pórtico 2 Pisos
            </button>
            <button
              onClick={() => {
                setNodos(PRESET_VIGA_CONTINUA.nodos);
                setBarras(PRESET_VIGA_CONTINUA.barras);
              }}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 cursor-pointer"
            >
              Preset: Viga Continua
            </button>

            <div className="h-5 w-px bg-slate-700 mx-1 hidden sm:block" />

            <button
              onClick={exportarSVG}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-sky-600 hover:bg-sky-500 text-white cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> SVG
            </button>
            <button
              onClick={exportarExcel}
              disabled={!!analisis.error}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
            </button>
            <button
              onClick={exportarPDF}
              disabled={!!analisis.error}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" /> PDF
            </button>
          </div>
        </header>

        {/* Layout Principal: Modelo (Izquierda) + Viewport Gráfico (Derecha) */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 mt-5">
          {/* Panel Izquierdo: Definición del Modelo FEM (5 columnas) */}
          <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden flex flex-col">
            {/* Tabs del Modelador */}
            <div className="grid grid-cols-3 bg-slate-100 border-b border-slate-200 p-1 gap-1">
              {[
                { id: "nodos", label: `Nudos (${nodos.length})` },
                { id: "barras", label: `Barras (${barras.length})` },
                { id: "secciones", label: "Secciones / Mat." },
              ].map((t) => (
                <button
                  key={t.id}
                  onClick={() => setTabEditor(t.id)}
                  className={`py-2 px-2 rounded-lg text-xs font-bold transition cursor-pointer ${
                    tabEditor === t.id
                      ? "bg-white text-slate-900 shadow-sm"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="p-4 overflow-x-auto max-h-[540px] overflow-y-auto">
              {/* TAB 1: NUDOS Y CARGAS NODALES */}
              {tabEditor === "nodos" && (
                <div>
                  <div className="flex justify-between items-center mb-2">
                    <span className="text-xs font-bold text-slate-500 uppercase">
                      Coordenadas (m), Apoyos y Cargas (ton, t·m)
                    </span>
                    <button
                      onClick={addNodo}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> Nudo
                    </button>
                  </div>

                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-y border-slate-200 text-slate-600">
                        <th className="py-1.5 px-1 text-left">ID</th>
                        <th className="py-1.5 px-1">X (m)</th>
                        <th className="py-1.5 px-1">Y (m)</th>
                        <th className="py-1.5 px-1">Apoyo</th>
                        <th className="py-1.5 px-1">Fx (t)</th>
                        <th className="py-1.5 px-1">Fy (t)</th>
                        <th className="py-1.5 px-1"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {nodos.map((n, idx) => (
                        <tr key={idx}>
                          <td className="py-1 px-1">
                            <input
                              value={n.id}
                              onChange={(e) => updateNodo(idx, "id", e.target.value)}
                              className="w-11 px-1 py-1 border rounded font-bold text-center"
                            />
                          </td>
                          <td className="py-1 px-1">
                            <input
                              type="number"
                              step="0.5"
                              value={n.x}
                              onChange={(e) => updateNodo(idx, "x", e.target.value)}
                              className="w-14 px-1 py-1 border rounded text-right"
                            />
                          </td>
                          <td className="py-1 px-1">
                            <input
                              type="number"
                              step="0.5"
                              value={n.y}
                              onChange={(e) => updateNodo(idx, "y", e.target.value)}
                              className="w-14 px-1 py-1 border rounded text-right"
                            />
                          </td>
                          <td className="py-1 px-1">
                            <select
                              value={n.apoyo}
                              onChange={(e) => updateNodo(idx, "apoyo", e.target.value)}
                              className="px-1 py-1 border rounded bg-white"
                            >
                              <option value="libre">Libre</option>
                              <option value="empotrado">Empotrado</option>
                              <option value="articulado">Articulado</option>
                              <option value="movil">Móvil Y</option>
                            </select>
                          </td>
                          <td className="py-1 px-1">
                            <input
                              type="number"
                              step="0.5"
                              value={n.fx}
                              onChange={(e) => updateNodo(idx, "fx", e.target.value)}
                              className="w-14 px-1 py-1 border rounded text-right"
                            />
                          </td>
                          <td className="py-1 px-1">
                            <input
                              type="number"
                              step="0.5"
                              value={n.fy}
                              onChange={(e) => updateNodo(idx, "fy", e.target.value)}
                              className="w-14 px-1 py-1 border rounded text-right"
                            />
                          </td>
                          <td className="py-1 px-1 text-center">
                            <button
                              onClick={() => removeNodo(idx)}
                              className="text-slate-400 hover:text-rose-600 cursor-pointer"
                              title="Eliminar nudo"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* TAB 2: ELEMENTOS FRAME Y CARGAS DISTRIBUIDAS */}
              {tabEditor === "barras" && (
                <div>
                  <div className="flex justify-between items-center mb-2">
                    <span className="text-xs font-bold text-slate-500 uppercase">
                      Conectividad, Sección y Carga w (ton/m)
                    </span>
                    <button
                      onClick={addBarra}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-sky-600 text-white text-xs font-semibold hover:bg-sky-700 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" /> Barra
                    </button>
                  </div>

                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-y border-slate-200 text-slate-600">
                        <th className="py-1.5 px-1 text-left">ID</th>
                        <th className="py-1.5 px-1">Ni</th>
                        <th className="py-1.5 px-1">Nj</th>
                        <th className="py-1.5 px-1">Sección</th>
                        <th className="py-1.5 px-1">w (t/m)</th>
                        <th className="py-1.5 px-1" title="Incluir Peso Propio">PP</th>
                        <th className="py-1.5 px-1"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {barras.map((b, idx) => (
                        <tr key={idx}>
                          <td className="py-1 px-1">
                            <input
                              value={b.id}
                              onChange={(e) => updateBarra(idx, "id", e.target.value)}
                              className="w-11 px-1 py-1 border rounded font-bold text-center"
                            />
                          </td>
                          <td className="py-1 px-1">
                            <select
                              value={b.ni}
                              onChange={(e) => updateBarra(idx, "ni", e.target.value)}
                              className="px-1 py-1 border rounded bg-white"
                            >
                              {nodos.map((n) => (
                                <option key={n.id} value={n.id}>
                                  {n.id}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-1 px-1">
                            <select
                              value={b.nj}
                              onChange={(e) => updateBarra(idx, "nj", e.target.value)}
                              className="px-1 py-1 border rounded bg-white"
                            >
                              {nodos.map((n) => (
                                <option key={n.id} value={n.id}>
                                  {n.id}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-1 px-1">
                            <select
                              value={b.secId}
                              onChange={(e) => updateBarra(idx, "secId", e.target.value)}
                              className="px-1 py-1 border rounded bg-white max-w-[105px]"
                            >
                              {secciones.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.nombre}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-1 px-1">
                            <input
                              type="number"
                              step="0.2"
                              value={b.w}
                              onChange={(e) => updateBarra(idx, "w", e.target.value)}
                              className="w-14 px-1 py-1 border rounded text-right"
                            />
                          </td>
                          <td className="py-1 px-1 text-center">
                            <input
                              type="checkbox"
                              checked={b.incluirPP}
                              onChange={(e) => updateBarra(idx, "incluirPP", e.target.checked)}
                            />
                          </td>
                          <td className="py-1 px-1 text-center">
                            <button
                              onClick={() => removeBarra(idx)}
                              className="text-slate-400 hover:text-rose-600 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {/* TAB 3: SECCIONES Y MATERIALES */}
              {tabEditor === "secciones" && (
                <div className="space-y-4">
                  <div>
                    <div className="text-xs font-bold text-slate-500 uppercase mb-2">
                      Secciones Transversales (cm)
                    </div>
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-50 border-y border-slate-200 text-slate-600">
                          <th className="py-1.5 px-2 text-left">Nombre</th>
                          <th className="py-1.5 px-2">Ancho b (cm)</th>
                          <th className="py-1.5 px-2">Peralte h (cm)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {secciones.map((s, idx) => (
                          <tr key={s.id}>
                            <td className="py-1.5 px-2">
                              <input
                                value={s.nombre}
                                onChange={(e) => updateSeccion(idx, "nombre", e.target.value)}
                                className="w-full px-1.5 py-1 border rounded font-semibold"
                              />
                            </td>
                            <td className="py-1.5 px-2">
                              <input
                                type="number"
                                step="5"
                                value={s.b}
                                onChange={(e) => updateSeccion(idx, "b", e.target.value)}
                                className="w-20 px-1.5 py-1 border rounded text-right"
                              />
                            </td>
                            <td className="py-1.5 px-2">
                              <input
                                type="number"
                                step="5"
                                value={s.h}
                                onChange={(e) => updateSeccion(idx, "h", e.target.value)}
                                className="w-20 px-1.5 py-1 border rounded text-right"
                              />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <div className="bg-slate-50 p-3 rounded-lg border border-slate-200 text-xs text-slate-600 space-y-1">
                    <div className="font-bold text-slate-800">Material Asignado por Defecto:</div>
                    <div>• Concreto f'c = 210 kg/cm² → E = 217,370 kg/cm² (15,000√f'c), γ = 2.40 ton/m³</div>
                  </div>
                </div>
              )}
            </div>

            {analisis.error && (
              <div className="m-4 p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold">
                {analisis.error}
              </div>
            )}
          </div>

          {/* Panel Derecho: Viewport SVG Interactivo + Tablas de Resultados (7 columnas) */}
          <div className="lg:col-span-7 space-y-4">
            {/* Barra de herramientas de visualización tipo ETABS */}
            <div className="bg-white border border-slate-200 rounded-xl p-3 shadow-sm flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: "momento", label: "Momento M (t·m)", color: "bg-rose-600" },
                  { id: "cortante", label: "Cortante V (t)", color: "bg-amber-600" },
                  { id: "axial", label: "Axial N (t)", color: "bg-emerald-600" },
                  { id: "deformada", label: "Deformada", color: "bg-sky-600" },
                ].map((btn) => (
                  <button
                    key={btn.id}
                    onClick={() => setVistaDiagrama(btn.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                      vistaDiagrama === btn.id
                        ? `${btn.color} text-white shadow-sm`
                        : "bg-slate-100 text-slate-700 hover:bg-slate-200"
                    }`}
                  >
                    {btn.label}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-3 text-xs">
                <label className="flex items-center gap-1.5 font-semibold text-slate-600">
                  Escala:
                  <input
                    type="range"
                    min="0.3"
                    max="2.5"
                    step="0.1"
                    value={escalaDiagrama}
                    onChange={(e) => setEscalaDiagrama(Number(e.target.value))}
                    className="w-20"
                  />
                </label>

                <label className="flex items-center gap-1 font-semibold text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mostrarEtiquetas}
                    onChange={(e) => setMostrarEtiquetas(e.target.checked)}
                  />
                  Valores
                </label>
              </div>
            </div>

            {/* Lienzo SVG */}
            <div className="bg-white border border-slate-200 rounded-xl p-3 shadow-sm">
              <ViewportFEMSVG
                svgRef={svgRef}
                nodos={nodos}
                barras={barras}
                analisis={analisis}
                vista={vistaDiagrama}
                escalaFactor={escalaDiagrama}
                mostrarEtiquetas={mostrarEtiquetas}
              />
            </div>

            {/* Tabla Resumen de Fuerzas Internas */}
            {!analisis.error && (
              <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm overflow-x-auto">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500 mb-2.5">
                  <Activity className="w-4 h-4 text-sky-600" />
                  Resultados de Elementos Frame (Envolvente por Barra)
                </div>
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-y border-slate-200 text-slate-600">
                      <th className="py-2 px-2 text-left">Barra</th>
                      <th className="py-2 px-2 text-left">Sección</th>
                      <th className="py-2 px-2 text-right">Axial N (t)</th>
                      <th className="py-2 px-2 text-right">Cortante V_i (t)</th>
                      <th className="py-2 px-2 text-right">Momento M_i (t·m)</th>
                      <th className="py-2 px-2 text-right">Momento M_j (t·m)</th>
                      <th className="py-2 px-2 text-right">M_max+ (t·m)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {analisis.resultadosBarras.map((rb) => (
                      <tr key={rb.id} className="hover:bg-slate-50">
                        <td className="py-1.5 px-2 font-bold text-slate-900">
                          {rb.id} <span className="text-slate-400 font-normal">({rb.ni}-{rb.nj})</span>
                        </td>
                        <td className="py-1.5 px-2 text-slate-600">{rb.secNombre}</td>
                        <td className="py-1.5 px-2 text-right font-mono">{rb.axialI.toFixed(2)}</td>
                        <td className="py-1.5 px-2 text-right font-mono">{rb.cortanteI.toFixed(2)}</td>
                        <td className="py-1.5 px-2 text-right font-mono">{rb.momentoI.toFixed(2)}</td>
                        <td className="py-1.5 px-2 text-right font-mono">{rb.momentoJ.toFixed(2)}</td>
                        <td className="py-1.5 px-2 text-right font-mono font-bold text-rose-700">
                          {rb.mMax.toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================================
// VIEWPORT GRÁFICO SVG (ESTRUCTURA, APOYOS, CARGAS Y DIAGRAMAS M/V/N/DEFORMADA)
// ============================================================================

function ViewportFEMSVG({ svgRef, nodos, barras, analisis, vista, escalaFactor, mostrarEtiquetas }) {
  const viewW = 820;
  const viewH = 500;
  const padX = 95;
  const padTop = 75;
  const padBottom = 85;

  const xs = nodos.map((n) => Number(n.x) || 0);
  const ys = nodos.map((n) => Number(n.y) || 0);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);

  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);

  const esc = Math.min((viewW - padX * 2) / spanX, (viewH - padTop - padBottom) / spanY);
  const offsetX = padX + (viewW - padX * 2 - spanX * esc) / 2;
  const offsetY = viewH - padBottom - (viewH - padTop - padBottom - spanY * esc) / 2;

  const toPx = (xm, ym) => [offsetX + (xm - minX) * esc, offsetY - (ym - minY) * esc];

  const nodeMap = new Map();
  nodos.forEach((n) => nodeMap.set(n.id, n));

  // Calcular escala visual automática para diagramas internos y deformada
  let maxValorDiagrama = 1;
  let maxDesp = 0.001;

  if (!analisis.error) {
    if (vista === "momento") {
      maxValorDiagrama = Math.max(
        0.1,
        ...analisis.resultadosBarras.flatMap((b) => b.puntos.map((p) => Math.abs(p.m)))
      );
    } else if (vista === "cortante") {
      maxValorDiagrama = Math.max(
        0.1,
        ...analisis.resultadosBarras.flatMap((b) => b.puntos.map((p) => Math.abs(p.v)))
      );
    } else if (vista === "axial") {
      maxValorDiagrama = Math.max(
        0.1,
        ...analisis.resultadosBarras.flatMap((b) => b.puntos.map((p) => Math.abs(p.n)))
      );
    } else if (vista === "deformada") {
      maxDesp = Math.max(
        1e-6,
        ...analisis.desplazamientos.map((d) => Math.hypot(d.ux, d.uy))
      );
    }
  }

  const alturaMaxDiagPx = 58 * escalaFactor;
  const factorDespPx = (48 * escalaFactor) / maxDesp;

  const colorDiagrama =
    vista === "momento"
      ? { stroke: "#e11d48", fill: "#fda4af" }
      : vista === "cortante"
      ? { stroke: "#d97706", fill: "#fcd34d" }
      : { stroke: "#059669", fill: "#6ee7b7" };

  return (
    <svg ref={svgRef} viewBox={`0 0 ${viewW} ${viewH}`} className="w-full h-auto bg-slate-950 rounded-lg">
      {/* Cuadrícula sutil de fondo */}
      <defs>
        <pattern id="gridFEM" width="30" height="30" patternUnits="userSpaceOnUse">
          <path d="M 30 0 L 0 0 0 30" fill="none" stroke="#1e293b" strokeWidth="0.8" />
        </pattern>
      </defs>
      <rect width={viewW} height={viewH} fill="url(#gridFEM)" />

      {/* Encabezado del Viewport */}
      <text x="20" y="28" fontSize="13.5" fontWeight="bold" fill="#f8fafc">
        MODELO FEM 2D — {vista === "momento" ? "DIAGRAMA DE MOMENTO FLECTOR (ton·m)" : vista === "cortante" ? "DIAGRAMA DE FUERZA CORTANTE (ton)" : vista === "axial" ? "DIAGRAMA DE FUERZA AXIAL (ton)" : "DEFORMADA AMPLIFICADA"}
      </text>
      <text x="20" y="45" fontSize="10.5" fill="#94a3b8">
        Nudos: {nodos.length} | Elementos Frame: {barras.length} | GDL Activos: {nodos.length * 3}
      </text>

      {/* 1. Diagramas de Esfuerzos Internos (M, V, N) */}
      {!analisis.error &&
        vista !== "deformada" &&
        analisis.resultadosBarras.map((rb) => {
          const nI = nodeMap.get(rb.ni);
          const nJ = nodeMap.get(rb.nj);
          if (!nI || !nJ) return null;

          const [x1, y1] = toPx(nI.x, nI.y);
          const [x2, y2] = toPx(nJ.x, nJ.y);

          const dx = x2 - x1;
          const dy = y2 - y1;
          const lenPx = Math.hypot(dx, dy);
          if (lenPx < 1) return null;

          // Vector normal hacia afuera/abajo en pantalla para convención de momentos positivos abajo
          const nx = -dy / lenPx;
          const ny = dx / lenPx;

          const polyPts = [[x1, y1]];
          rb.puntos.forEach((pt) => {
            const val = vista === "momento" ? pt.m : vista === "cortante" ? pt.v : pt.n;
            const offsetPx = (val / maxValorDiagrama) * alturaMaxDiagPx;
            const bx = x1 + pt.t * dx + nx * offsetPx;
            const by = y1 + pt.t * dy + ny * offsetPx;
            polyPts.push([bx, by]);
          });
          polyPts.push([x2, y2]);

          const pointsStr = polyPts.map((p) => p.join(",")).join(" ");

          // Punto medio para etiqueta
          const midPt = polyPts[Math.floor(polyPts.length / 2)];
          const valMid =
            vista === "momento"
              ? rb.puntos[10].m
              : vista === "cortante"
              ? rb.puntos[10].v
              : rb.puntos[10].n;

          return (
            <g key={`diag-${rb.id}`}>
              <polygon
                points={pointsStr}
                fill={colorDiagrama.fill}
                fillOpacity="0.28"
                stroke={colorDiagrama.stroke}
                strokeWidth="1.8"
              />
              {mostrarEtiquetas && (
                <>
                  {/* Etiqueta inicio */}
                  <text
                    x={polyPts[1][0]}
                    y={polyPts[1][1] - 4}
                    fontSize="9.5"
                    fill="#f8fafc"
                    fontWeight="bold"
                  >
                    {(vista === "momento" ? rb.momentoI : vista === "cortante" ? rb.cortanteI : rb.axialI).toFixed(2)}
                  </text>
                  {/* Etiqueta centro */}
                  {Math.abs(valMid) > 0.05 && (
                    <text
                      x={midPt[0]}
                      y={midPt[1] + 11}
                      fontSize="9.5"
                      fill="#fde047"
                      fontWeight="bold"
                      textAnchor="middle"
                    >
                      {valMid.toFixed(2)}
                    </text>
                  )}
                </>
              )}
            </g>
          );
        })}

      {/* 2. Elementos Estructurales Base (Barras) */}
      {barras.map((b) => {
        const nI = nodeMap.get(b.ni);
        const nJ = nodeMap.get(b.nj);
        if (!nI || !nJ) return null;
        const [x1, y1] = toPx(nI.x, nI.y);
        const [x2, y2] = toPx(nJ.x, nJ.y);

        return (
          <g key={b.id}>
            <line
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              stroke={vista === "deformada" ? "#475569" : "#38bdf8"}
              strokeWidth={vista === "deformada" ? "1.8" : "3.2"}
              strokeDasharray={vista === "deformada" ? "5 4" : undefined}
            />
            {mostrarEtiquetas && (
              <text
                x={(x1 + x2) / 2}
                y={(y1 + y2) / 2 - 6}
                fontSize="10"
                fill="#94a3b8"
                textAnchor="middle"
              >
                {b.id}
              </text>
            )}
          </g>
        );
      })}

      {/* 3. Estructura Deformada (si vista === 'deformada') */}
      {!analisis.error &&
        vista === "deformada" &&
        barras.map((b) => {
          const nI = nodeMap.get(b.ni);
          const nJ = nodeMap.get(b.nj);
          const dI = analisis.desplazamientos.find((d) => d.id === b.ni);
          const dJ = analisis.desplazamientos.find((d) => d.id === b.nj);
          if (!nI || !nJ || !dI || !dJ) return null;

          const [x1, y1] = toPx(nI.x, nI.y);
          const [x2, y2] = toPx(nJ.x, nJ.y);

          const dx1 = x1 + dI.ux * factorDespPx;
          const dy1 = y1 - dI.uy * factorDespPx;
          const dx2 = x2 + dJ.ux * factorDespPx;
          const dy2 = y2 - dJ.uy * factorDespPx;

          return (
            <line
              key={`def-${b.id}`}
              x1={dx1}
              y1={dy1}
              x2={dx2}
              y2={dy2}
              stroke="#38bdf8"
              strokeWidth="3"
            />
          );
        })}

      {/* 4. Nudos, Apoyos y Flechas de Carga Nodal */}
      {nodos.map((n) => {
        const [px, py] = toPx(n.x, n.y);
        const fx = Number(n.fx) || 0;
        const fy = Number(n.fy) || 0;

        return (
          <g key={n.id}>
            {/* Símbolo de apoyo */}
            {n.apoyo === "empotrado" && (
              <rect x={px - 11} y={py} width="22" height="7" fill="#64748b" stroke="#cbd5e1" strokeWidth="1" />
            )}
            {n.apoyo === "articulado" && (
              <polygon
                points={`${px},${py} ${px - 9},${py + 13} ${px + 9},${py + 13}`}
                fill="#475569"
                stroke="#cbd5e1"
                strokeWidth="1.2"
              />
            )}
            {n.apoyo === "movil" && (
              <>
                <polygon
                  points={`${px},${py} ${px - 8},${py + 10} ${px + 8},${py + 10}`}
                  fill="#475569"
                  stroke="#cbd5e1"
                  strokeWidth="1.2"
                />
                <circle cx={px - 4} cy={py + 13} r="2.2" fill="#cbd5e1" />
                <circle cx={px + 4} cy={py + 13} r="2.2" fill="#cbd5e1" />
              </>
            )}

            {/* Flecha Carga Horizontal Fx */}
            {fx !== 0 && (
              <g>
                <line
                  x1={fx > 0 ? px - 38 : px + 38}
                  y1={py}
                  x2={fx > 0 ? px - 6 : px + 6}
                  y2={py}
                  stroke="#f43f5e"
                  strokeWidth="2.2"
                />
                <polygon
                  points={
                    fx > 0
                      ? `${px - 5},${py} ${px - 13},${py - 4} ${px - 13},${py + 4}`
                      : `${px + 5},${py} ${px + 13},${py - 4} ${px + 13},${py + 4}`
                  }
                  fill="#f43f5e"
                />
                <text x={fx > 0 ? px - 42 : px + 42} y={py - 5} fontSize="9.5" fill="#fda4af" textAnchor={fx > 0 ? "end" : "start"}>
                  {fx}t
                </text>
              </g>
            )}

            {/* Flecha Carga Vertical Fy */}
            {fy !== 0 && (
              <g>
                <line
                  x1={px}
                  y1={fy < 0 ? py - 36 : py + 36}
                  x2={px}
                  y2={fy < 0 ? py - 6 : py + 6}
                  stroke="#f43f5e"
                  strokeWidth="2.2"
                />
                <polygon
                  points={
                    fy < 0
                      ? `${px},${py - 5} ${px - 4},${py - 13} ${px + 4},${py - 13}`
                      : `${px},${py + 5} ${px - 4},${py + 13} ${px + 4},${py + 13}`
                  }
                  fill="#f43f5e"
                />
                <text x={px + 6} y={fy < 0 ? py - 24 : py + 28} fontSize="9.5" fill="#fda4af">
                  {fy}t
                </text>
              </g>
            )}

            {/* Punto de Nudo */}
            <circle cx={px} cy={py} r="4" fill="#f8fafc" stroke="#0284c7" strokeWidth="1.8" />
            {mostrarEtiquetas && (
              <text x={px + 7} y={py - 6} fontSize="10" fontWeight="bold" fill="#e2e8f0">
                {n.id}
              </text>
            )}
          </g>
        );
      })}

      {/* 5. Reacciones en la parte inferior */}
      {!analisis.error && (
        <g transform={`translate(20, ${viewH - 36})`}>
          <text x="0" y="14" fontSize="10.5" fill="#cbd5e1" fontWeight="bold">
            Reacciones:{" "}
            {analisis.reacciones
              .map((r) => `${r.nodoId} [Ry=${r.ry.toFixed(1)}t, Rx=${r.rx.toFixed(1)}t, M=${r.mz.toFixed(1)}t·m]`)
              .join("   |   ")}
          </text>
        </g>
      )}
    </svg>
  );
}