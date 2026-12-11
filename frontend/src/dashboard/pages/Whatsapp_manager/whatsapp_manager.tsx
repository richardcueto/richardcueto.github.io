import { useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import {
  MessageCircle, Upload, Send, Search, Users, CheckCircle2, Clock3,
  AlertCircle, Settings, Download, Trash2, ExternalLink, ChevronRight,
  FileSpreadsheet, ShieldCheck, CircleHelp, RefreshCw
} from "lucide-react";
import "../../../style.css"

const EXTENSION_ID_KEY = "wa-manager-extension-id";
const DEFAULT_MESSAGE = "Hola {nombre}, tu pago está pendiente.";

function normalizePhone(value) {
  let s = String(value ?? "").trim().replace(/[^\d]/g, "");
  if (s.endsWith(".0")) s = s.slice(0, -2);
  return s;
}

function interpolate(template, contact) {
  return String(template || "").replace(/\{nombre\}/gi, contact.name || "")
    .replace(/\{telefono\}/gi, contact.phone || "");
}
function downloadWorkbook(rows) {
  const data = rows.map(({ name, phone, message, status }) => ({
    Nombre: name, Telefono: phone, Mensaje: message, Estado: status
  }));
  const ws = XLSX.utils.json_to_sheet(data);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Contactos");
  XLSX.writeFile(wb, "Contactos_resultado.xlsx");
}

export default function whatsapp_manager() {
  const fileRef = useRef(null);
  const [contacts, setContacts] = useState([]);
  const [template, setTemplate] = useState(DEFAULT_MESSAGE);
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState({});
  const [extensionId, setExtensionId] = useState(() => localStorage.getItem(EXTENSION_ID_KEY) || "");
  const [showSettings, setShowSettings] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [notice, setNotice] = useState({ type: "info", text: "Importa un archivo Excel para comenzar." });

  const filtered = useMemo(() => contacts.map((c, i) => ({ ...c, index: i }))
    .filter(c => `${c.name} ${c.phone}`.toLowerCase().includes(search.toLowerCase())), [contacts, search]);
  const chosen = contacts.map((c, i) => ({ ...c, index: i }))
    .filter(c => selected[c.index] && c.status !== "Preparado");
  const preparedCount = contacts.filter(c => c.status === "Preparado").length;
  const pendingCount = contacts.filter(c => c.status === "Pendiente").length;

  function importExcel(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = e => {
      try {
        const wb = XLSX.read(e.target.result, { type: "array" });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const raw = XLSX.utils.sheet_to_json(ws, { defval: "" });
        const mapped = raw.map((r, i) => {
          const lower = Object.fromEntries(Object.entries(r).map(([k, v]) => [String(k).trim().toLowerCase(), v]));
          const name = lower.nombre ?? lower.name ?? lower.contacto ?? "";
          const phone = normalizePhone(lower.telefono ?? lower.celular ?? lower.phone ?? lower.numero ?? "");
          const msg = lower.mensaje ?? lower.message ?? template;
          return {
            id: `${Date.now()}-${i}`, name: String(name).trim(),
            phone, message: String(msg || template),
            status: "Pendiente"
          };
        }).filter(c => c.phone && c.name);
        setContacts(mapped);
        setSelected({});
        setActiveIndex(-1);
        setNotice({ type: "success", text: `${mapped.length} contactos importados. Revisa los números antes de preparar mensajes.` });
      } catch {
        setNotice({ type: "error", text: "No se pudo leer el Excel. Comprueba que tenga encabezados Nombre y Telefono." });
      }
    };
    reader.readAsArrayBuffer(file);
  }

  function saveExtensionId(value) {
    setExtensionId(value.trim());
    localStorage.setItem(EXTENSION_ID_KEY, value.trim());
    setShowSettings(false);
    setNotice({ type: "success", text: "ID de extensión guardado en este navegador." });
  }

  async function sendToExtension(contact) {
    if (!extensionId) {
      setShowSettings(true);
      setNotice({ type: "error", text: "Primero configura el ID de la extensión de Chrome." });
      return false;
    }
    if (!window.chrome?.runtime?.sendMessage) {
      setNotice({ type: "error", text: "No se detecta la API de extensiones. Abre este panel en http://127.0.0.1:5173 y verifica la extensión." });
      return false;
    }
    const message = interpolate(contact.message || template, contact);
    const url = `https://web.whatsapp.com/send?${new URLSearchParams({ phone: contact.phone, text: message }).toString()}`;
    try {
      const result = await new Promise((resolve, reject) => {
        window.chrome.runtime.sendMessage(extensionId, { type: "WA_MANAGER_PREPARE", url }, response => {
          const err = window.chrome.runtime.lastError;
          if (err) reject(new Error(err.message));
          else resolve(response);
        });
      });
      if (!result?.ok) throw new Error(result?.error || "La extensión no respondió.");
      setContacts(prev => prev.map(c => c.id === contact.id ? { ...c, status: "Preparado" } : c));
      setNotice({ type: "success", text: `Conversación preparada para ${contact.name}. Envía el mensaje manualmente en WhatsApp.` });
      return true;
    } catch (err) {
      setNotice({ type: "error", text: `No se pudo contactar con la extensión: ${err.message}` });
      return false;
    }
  }

  async function prepareNext() {
    const next = chosen[0];
    if (!next) {
      setNotice({ type: "info", text: "No hay contactos seleccionados pendientes de preparar." });
      return;
    }
    setActiveIndex(next.index);
    await sendToExtension(next);
  }

  function markPending(index) {
    setContacts(prev => prev.map((c, i) => i === index ? { ...c, status: "Pendiente" } : c));
    setNotice({ type: "info", text: "Contacto devuelto a Pendiente." });
  }

  function toggleAll(checked) {
    const next = {};
    filtered.forEach(c => { if (c.status === "Pendiente") next[c.index] = checked; });
    setSelected(next);
  }

  function exportResults() {
    downloadWorkbook(contacts);
    setNotice({ type: "success", text: "Se descargó el Excel con los estados actuales." });
  }

  const selectedCount = Object.values(selected).filter(Boolean).length;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <div className="brand"><div className="brand-icon"><MessageCircle size={22}/></div><div><strong>WhatsApp</strong><span>MANAGER</span></div></div>
        <div className="side-label">GESTIÓN</div>
        <div className="side-link active"><Users size={18}/> Contactos</div>
        <div className="side-link" onClick={() => setShowSettings(true)}><Settings size={18}/> Configuración</div>
        <div className="sidebar-bottom"><ShieldCheck size={17}/><span>Envío manual seguro</span></div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div><div className="eyebrow">CENTRO DE CAMPAÑAS</div><h1>Gestión de mensajes</h1><p>Importa contactos y prepara mensajes personalizados en WhatsApp Web.</p></div>
          <button className="button button-light" onClick={() => setShowSettings(true)}><Settings size={17}/> Configuración</button>
        </header>

        <section className="stats">
          <div className="stat-card"><div className="stat-icon green"><Users size={19}/></div><div><span>Contactos</span><strong>{contacts.length}</strong></div></div>
          <div className="stat-card"><div className="stat-icon amber"><Clock3 size={19}/></div><div><span>Pendientes</span><strong>{pendingCount}</strong></div></div>
          <div className="stat-card"><div className="stat-icon blue"><CheckCircle2 size={19}/></div><div><span>Preparados</span><strong>{preparedCount}</strong></div></div>
          <div className="stat-card"><div className="stat-icon violet"><Send size={19}/></div><div><span>Seleccionados</span><strong>{selectedCount}</strong></div></div>
        </section>

        <section className="workspace">
          <div className="left-column">
            <div className="panel">
              <div className="panel-heading"><div><h2>Contactos</h2><p>Importa tu lista desde un archivo Excel.</p></div><FileSpreadsheet size={21} className="muted-icon"/></div>
              <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" hidden onChange={e => importExcel(e.target.files?.[0])}/>
              <button className="upload-zone" onClick={() => fileRef.current?.click()}>
                <div className="upload-icon"><Upload size={23}/></div><strong>Seleccionar archivo Excel</strong><span>Formatos XLSX, XLS o CSV</span>
              </button>
              <div className="hint"><CircleHelp size={15}/> Columnas reconocidas: Nombre, Telefono, Mensaje (opcional).</div>
            </div>

            <div className="panel message-panel">
              <div className="panel-heading"><div><h2>Mensaje predeterminado</h2><p>Usa variables para personalizar el texto.</p></div><MessageCircle size={21} className="muted-icon"/></div>
              <textarea value={template} onChange={e => setTemplate(e.target.value)} rows={4}/>
              <div className="variables"><span>Variables disponibles:</span><button onClick={() => setTemplate(v => v + "{nombre}")}>{"{nombre}"}</button><button onClick={() => setTemplate(v => v + "{telefono}")}>{"{telefono}"}</button></div>
              <div className="preview"><span>VISTA PREVIA</span><p>{interpolate(template, contacts[0] || { name: "Milagros", phone: "51930554795" })}</p></div>
            </div>
          </div>

          <div className="panel table-panel">
            <div className="table-top"><div><h2>Lista de destinatarios</h2><p>{contacts.length} registros cargados</p></div><button className="icon-button" title="Exportar Excel" onClick={exportResults} disabled={!contacts.length}><Download size={18}/></button></div>
            <div className="table-tools"><div className="search"><Search size={16}/><input value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar contacto..."/></div><button className="text-button" onClick={() => toggleAll(true)}>Seleccionar pendientes</button></div>
            <div className="table-wrap">
              <table><thead><tr><th><input type="checkbox" onChange={e => toggleAll(e.target.checked)}/></th><th>CONTACTO</th><th>TELÉFONO</th><th>ESTADO</th><th></th></tr></thead>
                <tbody>
                  {filtered.map(c => <tr key={c.id}>
                    <td><input type="checkbox" checked={!!selected[c.index]} disabled={c.status !== "Pendiente"} onChange={e => setSelected(s => ({ ...s, [c.index]: e.target.checked }))}/></td>
                    <td><div className="person"><div className="avatar">{(c.name[0] || "?").toUpperCase()}</div><strong>{c.name}</strong></div></td>
                    <td className="phone">{c.phone}</td>
                    <td><span className={`status ${c.status === "Preparado" ? "done" : "pending"}`}>{c.status}</span></td>
                    <td><button className="row-action" title="Volver a pendiente" onClick={() => markPending(c.index)}><RefreshCw size={15}/></button></td>
                  </tr>)}
                  {!filtered.length && <tr><td colSpan="5" className="empty">{contacts.length ? "No hay coincidencias." : "Importa un Excel para visualizar los contactos."}</td></tr>}
                </tbody>
              </table>
            </div>
            <div className="table-footer"><span>Mostrando {filtered.length} de {contacts.length}</span><span>{selectedCount} seleccionados</span></div>
          </div>
        </section>

        <section className="bottom-bar">
          <div className="notice"><span className={`notice-dot ${notice.type}`}></span><span>{notice.text}</span></div>
          <div className="actions">
            <button className="button button-light" onClick={() => { setContacts([]); setSelected({}); setActiveIndex(-1); }}><Trash2 size={16}/> Limpiar</button>
            <button className="button button-primary" onClick={prepareNext} disabled={!selectedCount}><Send size={17}/> Preparar siguiente <ChevronRight size={17}/></button>
          </div>
        </section>

        <footer>WhatsApp Manager · La aplicación prepara conversaciones; el envío siempre se confirma manualmente en WhatsApp Web.</footer>
      </main>

      {showSettings && <div className="modal-backdrop" onClick={() => setShowSettings(false)}><div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-head"><div><h2>Configuración de extensión</h2><p>Conecta este panel con tu extensión local de Chrome.</p></div><button className="icon-button" onClick={() => setShowSettings(false)}>×</button></div>
        <label>ID de la extensión Chrome</label>
        <input className="modal-input" value={extensionId} onChange={e => setExtensionId(e.target.value)} placeholder="abcdefghijklmnop..."/>
        <div className="modal-help">En chrome://extensions activa el modo desarrollador y copia el ID de WhatsApp Manager.</div>
        <div className="modal-actions"><button className="button button-light" onClick={() => setShowSettings(false)}>Cancelar</button><button className="button button-primary" onClick={() => saveExtensionId(extensionId)}>Guardar configuración</button></div>
      </div></div>}
    </div>
  );
}