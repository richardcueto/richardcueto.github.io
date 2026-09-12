import { Route, Routes } from 'react-router-dom';
import Layout from '../../puntoVenta/layout/layout';

//🟢 RUTAS PÚBLICAS (Heredan Header, ScrollUp y Footer)
import Usuario from '../../puntoVenta/pages/usuarios/page';
import Mantenedor from '../../puntoVenta/pages/mantenedor/page';
import Ventas from '../../puntoVenta/pages/ventas/page';
import Compras from '../../puntoVenta/pages/compras/page';
import Clientes from '../../puntoVenta/pages/clientes/page';
import Proveedores from '../../puntoVenta/pages/proveedores/page';
import Reporte from '../../puntoVenta/pages/reporte/page';
import AcercaDe from '../../puntoVenta/pages/acercaDe/page';

export default function PuntoVenta() {

  return (
    <>
      <Routes>

        {/* 🟢 RUTAS PÚBLICAS (Heredan Header, ScrollUp y Footer) */}
        <Route element={<Layout />}>
          <Route index element={<>hola</> } />
          <Route path='usuarios' element={<Usuario />}/>
          <Route path='mantenedor' element={<Mantenedor />}/>
          <Route path='ventas' element={<Ventas />}/>
          <Route path='compras' element={<Compras />}/>
          <Route path='clientes' element={<Clientes />}/>
          <Route path='proveedores' element={<Proveedores />}/>
          <Route path='reporte' element={<Reporte />}/>
          <Route path='acercade' element={<AcercaDe />}/>
        </Route>

      </Routes>
    </>
  );
};

