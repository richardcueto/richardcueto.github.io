import { Route, Routes } from "react-router-dom";
import NotFound from "../../dashboard/pages/OtherPage/NotFound";

import Diseño_hidraulico from "../../dashboard/pages/Hidraulica/Diseño_hidraulico";
import Diseño_hidraulico_estructural from "../../dashboard/pages/Hidraulica/Diseño_hidraulico_estructural";

import Concreto from "../../dashboard/pages/Concreto Armado/concreto";

import Cimentaciones from "../../dashboard/pages/Cimentaciones/cimentaciones";

import Analisis_estructural from "../../dashboard/pages/Analisis_estructural/analisis";

import Whatsapp_manager from "../../dashboard/pages/Whatsapp_manager/whatsapp_manager";


import AppLayout from "../../dashboard/layout/AppLayout";
import { ScrollToTop } from "../../dashboard/components/common/ScrollToTop";
import Home from "../../dashboard/pages/Dashboard/Home";
import Blog from "../../dashboard/pages/Blog/blog";

const Dashboard = () => {
  return (
    <>
      <ScrollToTop />
      <Routes>
        {/* Dashboard Layout */}
        <Route element={<AppLayout />}>
          <Route index element={<Home />} />

          {/* Hridraulica */}
          <Route path="diseño_hidraulico" element={<Diseño_hidraulico />} />
          <Route path="diseño_hidraulico_estructural" element={<Diseño_hidraulico_estructural />} />

          {/* Concreto armado */}
          <Route path="concreto" element={<Concreto />} />

          {/* Cimentaciones */}
          <Route path="cimentaciones" element={<Cimentaciones />} />

          {/* Analisis estructural */}
          <Route path="analisis" element={<Analisis_estructural />} />

          {/* Whatsapp manager */}
          <Route path="whatsapp manager" element={<Whatsapp_manager />} />

          {/* Blog */} 
          <Route path="blog" element={<Blog />} />
        </Route>     
        {/* Fallback  */}
        <Route path="*" element={<NotFound />} />
      </Routes>
    </>
  );
};

export default Dashboard;