import { useEffect, useState } from "react";
import {
  supabase_proyectos_selecionar,
  supabase_proyectos_insertar,
  supabase_proyectos_Actualizar,
  supabase_proyectos_Eliminar,
} from "../../services/baseDatos";

interface Partida {
  id: number;
  codigo: string;
  descripcion: string;
  unidad: string;
}

interface Recurso {
  apu_id: number;
  insumos: {
    descripcion:string,
    precio:number
  }
  cuadrilla: number;
  cantidad: number;
  precio: number;
}

interface Props {
  partidaId: number | null;
}
export default function Presupuesto() {
  const [busqueda, setBusqueda] = useState("");
  const [partidas, setPartidas] = useState<Partida[]>([]);
  const [partidaSelect, setPartidadSelect] =useState<number>(0);

  const cargarPartida = async () => {
    const data = await supabase_proyectos_selecionar({
      tabla: "partidas",
      select: `id,codigo,descripcion,unidad`
    });
    if (data) setPartidas(data as unknown as Partida[]);
  };

  useEffect(() => {
    cargarPartida();
  }, []);
  // }, [partidaId]);

  const partidasFiltradas = partidas?.filter(
    (partida) =>
      partida.descripcion.toLowerCase().includes(busqueda.toLowerCase()) ||
      partida.codigo?.toLowerCase().includes(busqueda.toLowerCase())
  );

  const seleccionar = (item: any) => {
    console.log(item);
  };

  return (
    <div className="bg-white shadow-md rounded-lg p-4 border border-gray-200">
      {/* Input de Buscador */}
      <div className="mb-4">
        <input
          type="text"
          placeholder="Buscar partida por descripción o código..."
          value={busqueda}
          onChange={(e) => {
            setBusqueda(e.target.value);
            setPaginaActual(1); // Reiniciar a la página 1 al buscar
          }}
          className="w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
      </div>

      <table className="bg-white text-black w-full">
        <thead>
          <tr>
            <th>Codigo</th>
            <th>Descripcion</th>
            <th>id</th>
            <th>Unidad</th>
          </tr>
        </thead>
        <tbody className="text-center">
          {partidasFiltradas?.slice(1, 10).map((partida) => (
            <tr
              key={partida.id}
              onClick={() => {
                setPartidadSelect(partida.id);
              }}
            >
              {/* <td>
                <button
                  className="btn_editar_update"
                  type="button"
                  onClick={() => {

                    // if (usuario.idusuario) setIdSeleccionado(usuario.idusuario)

                    // setUsuarioSeleccionado(usuario);
                    // setOpen(true);
                  }}
                >{usuario.idusuario}
                </button>
              </td> */}
              <td>{partida.codigo}</td>
              <td>{partida.descripcion}</td>
              <td>{partida.id}</td>
              <td>{partida.unidad}</td>
              {/* <td>{usuario.estado == 1 ? "Activo" : "Inactivo"}</td> */}
              <td>
                <button
                  className="btn_eliminar"
                  type="button"
                  // onClick={() => eliminarUsuario(usuario.idusuario)}
                >
                  Eliminar
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <Apu partidaId={partidaSelect}></Apu>
    </div>
  );
}

function Apu({partidaId =1}:Props) {
  const [recursos, setRecursos] = useState<Recurso[]>([]);
  const [rendimiento, setRendimiento] = useState<number>(9);

  const cargarApuDetalle = async () => {
    const data = await supabase_proyectos_selecionar({
      tabla: "apu_detalle",
      select: `
      apu_id,
      insumos: insumo_id(
        descripcion,
        precio
      ),
      cuadrilla,
      cantidad
      `,
      where:{apu_id:partidaId}
    });
    console.log(data);
    
    if (data) setRecursos(data as unknown as Recurso[]);
  };

  useEffect(() => {
    if (!partidaId) return;

    cargarApuDetalle()
    
  }, [partidaId]);
  
  const handleInputChange = (id: number, field: keyof Recurso, value: number) => {
    Recursos(prev =>
      prev.map(item => {
        if (item.id === id) {
          const updated = { ...item, [field]: value };
          return updated;
        }
        return item;
      })
    );
  };

  const calcularParcial = (item: Recurso) => {
    return (item.cantidad * item.precio).toFixed(2);
  };
  
  

  if (!partidaId) {
    return <div className="p-6 text-gray-500">Selecciona una partida en la tabla izquierda para ver su APU.</div>;
  }

  return (
    <div className="bg-white shadow-md rounded-lg p-4 border border-gray-200">
      
      {/* Cabecera superior con Rendimiento y Guardar */}
      <div className="flex justify-between items-center mb-4 border-b pb-3">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-sm">Rend.:</span>
          <input
            type="number"
            value={rendimiento}
            onChange={(e) => setRendimiento(Number(e.target.value))}
            className="border rounded px-2 py-1 w-16 text-center"
          />
          <span className="text-sm text-gray-600">M3/día</span>
        </div>
        <button className="bg-green-600 hover:bg-green-700 text-white px-4 py-1.5 rounded text-sm font-medium">
          Guardar
        </button>
      </div>

      {/* Tabla de Recursos */}
      <table className="w-full text-left border-collapse">
        <thead>
          <tr className="bg-gray-100 text-xs text-gray-700 uppercase">
            <th className="p-2">Tip</th>
            <th className="p-2">Descripción</th>
            <th className="p-2">Cuadrilla</th>
            <th className="p-2">Cantidad</th>
            <th className="p-2">Precio</th>
            <th className="p-2">Parcial</th>
          </tr>
        </thead>
        <tbody className="text-sm">
          {recursos.map(item => (
            <tr key={item.apu_id} className="border-b hover:bg-gray-50">
              <td className="p-2 font-bold text-xs">
                <span className={`px-1.5 py-0.5 rounded text-white ${
                  item.tipo === 'MO' ? 'bg-amber-600' : item.tipo === 'MAT' ? 'bg-emerald-600' : 'bg-blue-600'
                }`}>
                  {item.tipo}
                </span>
              </td>
              <td className="p-2">{item.insumos.descripcion}</td>
              <td className="p-2">
                <input
                  type="number"
                  value={item.cuadrilla}
                  onChange={(e) => handleInputChange(item.apu_id, 'cuadrilla', Number(e.target.value))}
                  className="border rounded px-1 w-20 text-right"
                />
              </td>
              <td className="p-2">
                <input
                  type="number"
                  value={item.cantidad}
                  onChange={(e) => handleInputChange(item.apu_id, 'cantidad', Number(e.target.value))}
                  className="border rounded px-1 w-20 text-right"
                />
              </td>
              <td className="p-2">
                <input
                  type="number"
                  value={item.insumos.precio}
                  onChange={(e) => handleInputChange(item.apu_id, 'precio', Number(e.target.value))}
                  className="border rounded px-1 w-20 text-right"
                />
              </td>
              <td className="p-2 font-medium text-right">S/ {calcularParcial(item)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
