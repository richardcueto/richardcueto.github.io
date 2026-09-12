import { useEffect, useState } from 'react';

//spreadsheet
  const api_key='AIzaSyDznsiBK9rI54ueTkqVxFUWWAOf0yZNmIw';
  const id_spreadSheet='1uPTkmG7y2j2ccRjsbvn-gnBdPqhcQciQaOKZ0e-40JU';
  const rango = 'Ventas!A2:C100';
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${id_spreadSheet}/values/${rango}?key=${api_key}`

type DataVenta = [string, string, string];

export default function VentasWhatsapp() {

  const [ventas, setVentas]=useState<DataVenta[]>([]);

  useEffect(() => {
    async function cargarDatos() {
      try{
        const respuesta = await fetch(url);
        const data = await respuesta.json();
        console.log(data)
        if (data){
          setVentas(data.values);
        }
      }catch (error){
        console.error("Error cargando los datos:",error)
      }
    }
    cargarDatos();
  }, []);
  
  const obtenerLinkDirectoDrive = (urlDrive: string) => {
    if (!urlDrive) return "https://via.placeholder.com/300";
    const urlLimpia = urlDrive.trim();

    if (urlLimpia.includes("drive.google.com")) {
      // Buscamos la ID del archivo en el link de Drive
      const match = urlLimpia.match(/\/d\/([^/]+)/);
      if (match && match[1]) {
        const id = match[1];
        // Usamos un proxy público de imágenes para saltar la protección de Drive
        return `https://lh3.googleusercontent.com/d/${id}=s1000`;
      }
    }
    return urlLimpia;
  };

  return (
    <>
      <h1 className='text-black text-center text-3xl text-shadow-black'>Bienvenidos a mi tienda online de productos</h1>
      <div className='grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-6 p-4 max-w-7xl mx-auto'>
        {ventas.map((fila,index) => {
          const imagenUrl = obtenerLinkDirectoDrive(fila[2]);
          const mensajeWhatsApp = `Hola, quiero información sobre el producto: ${fila[0] || 'Interés'}`;

          return (
          <div key={index} className="max-w-sm mx-auto bg-white rounded-3xl border-slate-100 p-5 transition-all duration-300 hover:shadow-2xl">
            <div className="bg-slate-50 rounded-2xl p-6 flex justify-center items-center border border-slate-100">
                <img
                className="h-32 w-auto object-contain drop-shadow-md transition-transform duration-300 hover:scale-105"
                src={imagenUrl}
                alt={`Imagen de ${fila[0]}`}
                referrerPolicy="no-referrer"
                />
            </div>
            
            <div className="mt-5 px-2">
                <h3 className="text-xl font-bold text-slate-800 tracking-tight capitalize">
                    {fila[0]}
                </h3>
                <p className="text-sm font-medium text-slate-400 mt-1">
                    {fila[1]}
                </p>
            </div>

            <div className="mt-6">
                <a
                    href={`https://wa.me/51930554795?text=${encodeURIComponent(mensajeWhatsApp)}`}
                    className="flex items-center justify-center gap-2 w-full bg-emerald-500 hover:bg-emerald-600 text-white font-semibold py-3 px-4 rounded-xl shadow-emerald-100 transition-all duration-200 text-sm"
                    target="_blank"
                    rel="noopener noreferrer"
                >
                    <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z"/>
                    </svg>
                    Contactar por WhatsApp
                </a>
            </div>
          </div>
          )
        })}
      </div>
    </>
  );
}
