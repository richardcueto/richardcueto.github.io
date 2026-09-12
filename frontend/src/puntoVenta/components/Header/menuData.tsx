import { Menu } from "../../../puntoVenta/types/menu"

import { 
  Users, 
  Wrench, 
  Tag, 
  ShoppingCart, 
  UserCheck, 
  Contact, 
  BarChart3, 
  Info
} from 'lucide-react';

const menuData: Menu[] = [
  { id: 'usuarios', label: 'Usuarios', icon: Users, path:"/puntoVenta/usuarios" },
  { id: 'mantenedor', label: 'Mantenedor', icon: Wrench, path:"/puntoVenta/mantenedor" },
  { id: 'ventas', label: 'Ventas', icon: Tag, path:"/puntoVenta/ventas" },
  { id: 'compras', label: 'Compras', icon: ShoppingCart, path:"/puntoVenta/compras" },
  { id: 'clientes', label: 'Clientes', icon: UserCheck, path:"/puntoVenta/clientes" },
  { id: 'proveedores', label: 'Proveedores', icon: Contact, path:"/puntoVenta/proveedores" },
  { id: 'reporte', label: 'Reporte', icon: BarChart3, path:"/puntoVenta/reporte" },
  { id: 'acerca', label: 'Acerca De', icon: Info, path:"/puntoVenta/acercade" },
];
export default menuData;


