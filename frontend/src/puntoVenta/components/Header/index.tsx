import { useState } from "react";
import menuData from "./menuData";
import { Link } from "react-router-dom";

export default function Header() {
    const [activeTab, setActiveTab] = useState('usuarios');

    return(
        <>
            <header>
                <div className="bg-blue-900 text-white flex items-center justify-between">
                    <h1 className="font-bold text-2xl">Sistema de Ventas</h1>
                    <div className="flex border border-amber-300 items-center">
                    <p>Usuario: Richard Cueto</p>
                    <button className="border border-blue-500 m-2 p-2">Salir</button>
                    </div>
                </div>

                <nav className="flex justify-between">
                    {menuData.map((item) => {
                        const IconComponent = item.icon;
                        const isActive = activeTab === item.id;

                        return (
                        <Link
                            to={item.path}
                            onClick={() => setActiveTab(item.id)}
                            className={`${isActive ? 'bg-green-200' : 'bg-gray-200'}`}
                        >
                            <IconComponent size={28} strokeWidth={2} />
                            <span>{item.label}</span>
                        </Link>
                        );
                    })}
                </nav>
            </header>
        </>
    );
}