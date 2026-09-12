import { Outlet } from 'react-router-dom';
import Header from '../../puntoVenta/components/Header';

export default function Layout() {

  return (
    <div className='bg-blue-200 h-screen'>
      <Header/>
      <main>
        <Outlet/>
      </main>
    </div>
  );
};