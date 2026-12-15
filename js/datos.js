/* Servisol Group · contenido de respaldo de la página.
   El contenido real se lee de Supabase (esquema "web") y se edita desde el modo administrador.
   Este archivo solo se usa si Supabase no responde. */
window.SERVISOL = {
  empresa: {
    nombre: "Servisol Group",
    razonSocial: "Servicom Industriales S.A.S.",
    ciudad: "Cartagena de Indias",
    nit: "", // por completar
  },

  /* Un número por área, en el mismo orden que la página anterior de Servicom */
  whatsapp: [
    { id: "gerencia", area: "Gerencia", numero: "573105017944", visible: "310 501 79 44",
      mensaje: "Hola, quiero comunicarme con gerencia.", icono: "edificio" },
    { id: "servicios", area: "Servicios y cotizaciones", numero: "573105036080", visible: "310 503 60 80",
      mensaje: "Hola, quiero cotizar un servicio con Servisol.", icono: "camion" },
    { id: "facturacion", area: "Facturación", numero: "573105016930", visible: "310 501 69 30",
      mensaje: "Hola, tengo una consulta de facturación.", icono: "factura" },
  ],

  /* Correos por área. clave = access key de Web3Forms (la crea el cliente en web3forms.com).
     Mientras diga "PENDIENTE", el formulario ofrece escribir por correo o WhatsApp. */
  correos: [
    { id: "gerencia", area: "Gerencia", correo: "gerencia@servicomindustriales.com", clave: "97428081-4f89-43f2-923e-06b72eb1da68" },
    { id: "servicios", area: "Servicios y cotizaciones", correo: "servicios@servicomindustriales.com", clave: "PENDIENTE" },
    { id: "facturacion", area: "Facturación", correo: "facturacion@servicomindustriales.com", clave: "PENDIENTE" },
  ],

  /* Catálogo. foto: nombre base en img/fotos (null = foto pendiente).
     precio: null = se muestra "Solicitar cotización"; ej. { valor: "120.000", unidad: "por día" } */
  servicios: [
    { id: "combustibles", nombre: "Distribución de combustibles", foto: "carrotanques-refineria",
      descripcion: "Suministramos diésel, gasolina y combustibles industriales a empresas, estaciones de servicio y flotas, con entregas programadas o suministro continuo según su operación.",
      etiquetas: ["Entregas programadas", "Suministro continuo", "Transporte certificado"], precio: null, visible: true },
    { id: "transporte", nombre: "Transporte de líquidos y carga seca", foto: "cama-plana-llantas",
      descripcion: "Carrotanques cisterna de 10, 22 y 35 m³, carrocería de estaca y cama baja de 2, 3 y 4 ejes para carga extralarga y extradimensionada.",
      etiquetas: ["Cisternas 10–35 m³", "Cama baja 2–4 ejes", "Tractocamión y doble troque", "Cabezote de enganche"], precio: null, visible: true },
    { id: "residuos", nombre: "Gestión de residuos", foto: "canecas",
      descripcion: "Recolectamos, transportamos y entregamos a disposición final residuos industriales y especiales, con plantas y rellenos autorizados.",
      etiquetas: ["Aguas residuales y ARD", "Agua de producción", "Salmueras", "Lodos y cortes base agua", "Residuos peligrosos"], precio: null, visible: true },
    { id: "banos", nombre: "Baños portátiles", foto: "banos-portatiles",
      descripcion: "Baños portátiles para obras, campamentos y eventos.",
      etiquetas: ["Obras", "Campamentos", "Eventos"], precio: null, visible: true },
    { id: "maquinaria", nombre: "Maquinaria pesada", foto: "excavadora",
      descripcion: "Equipos para obra y movimiento de tierra, como excavadoras.",
      etiquetas: ["Excavadoras", "Movimiento de tierra"], precio: null, visible: true },
    { id: "tanques", nombre: "Tanques de almacenamiento", foto: "tanque-frac",
      descripcion: "Tanques metálicos para almacenar líquidos en campo o en planta.",
      etiquetas: ["Almacenamiento temporal", "En campo o planta"], precio: null, visible: true },
    { id: "llenadero", nombre: "Llenadero de agua", foto: "llenadero",
      descripcion: "Punto de cargue de agua para carrotanques.",
      etiquetas: ["Cargue de carrotanques"], precio: null, visible: true },
    { id: "parqueadero", nombre: "Parqueadero", foto: "parqueadero",
      descripcion: "Parqueadero para vehículos de carga y tractocamiones.",
      etiquetas: ["Vehículos de carga", "Tractocamiones"], precio: null, visible: true },
    { id: "estacion", nombre: "Estación de gasolina", foto: "estacion",
      descripcion: "Estación de servicio con diésel y gasolina.",
      etiquetas: ["Diésel", "Gasolina"], precio: null, visible: true },
  ],
};
