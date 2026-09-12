import { useState, useEffect } from "react";
import { supabase_insertar, supabase_selecionar, supabase_Actualizar, supabase_Eliminar } from "../../../services/baseDatos";
import { Categoria } from "../../types/puntoVenta";

export default function Mantenedor() {
  const [categorias, setCategorias] = useState<Categoria[]>([]);

  const cargarCategoria = async () => {
    const data = await supabase_selecionar({tabla:"categoria",select:`
      idcategoria,
      descripcion,
      estado,
      fecharegistro
      `}
    )

    console.log(data)
    if (data) setCategorias((data as unknown) as Categoria[]);
  }

  useEffect(() => {
    cargarCategoria();
  },[])

  return(
      <section>
          <table className="bg-white text-black w-full">
              <thead>
                  <tr>
                      <th>#</th>
                      <th>Descripcion</th>
                      <th>Estado</th>
                      <th>Fecha</th>
                  </tr>
              </thead>
              <tbody className="text-center">
                  {categorias.map((categoria)=>(
                  <tr key={categoria.idcategoria}>
                      <td>
                          <button
                          className="btn_editar_update"
                          type="button"
                          onClick={() => {

                              // if (usuario.idusuario) setIdSeleccionado(usuario.idusuario)

                              // setUsuarioSeleccionado(usuario);
                              // setOpen(true);
                          }}
                          >{categoria.idcategoria}
                          </button>
                      </td>
                      <td>{categoria.descripcion}</td>
                      <td>{categoria.estado == 1 ? "Activo" : "Inactivo"}</td>
                      <td>{categoria.fecharegistro}</td>
                      <td>
                          <button
                          className="btn_eliminar"
                          type="button"
                          // onClick={() => eliminarUsuario(usuario.idusuario)}
                          >Eliminar</button>
                      </td>
                  </tr>
              ))}
              </tbody>
          </table>
      </section>
  );
}