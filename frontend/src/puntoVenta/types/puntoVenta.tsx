type Rol = {
  idrol?: number;
  descripcion: string;
  fecharegistro?: string;
};

export type Usuarios = {
  idusuario?: number | undefined;
  documento: string;
  nombrecompleto: string;
  correo: string;
  clave: string;
  rol: Rol;
  estado: number;
  fecharegistro: string;
};

export type Categoria = {
  idcategoria?: number | undefined;
  descripcion: string;
  estado: number;
  fecharegistro: string;
};


