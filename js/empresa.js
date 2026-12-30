/* Servisol Group · datos de la empresa para los recibos y tiquetes impresos.
   Los usan los papeles de Servicios, Llenadero, Parqueadero y Nómina: si cambian, se cambian aquí. */
(function (raiz) {
  'use strict';
  const EMPRESA = {
    nombre: 'Servisol Group',
    lineas: ['SERVICOM INDUSTRIALES S.A.S.', 'NIT 900.614.330-6', 'Br. Arroz Barato Cl 71 56 116', 'Zona Industrial Mamonal',
      'Cartagena, Bolívar', '3105017944 - 3105016930', '3105036080'],
    // Recibos de entrada y de pago del Parqueadero
    servi10: ['EDS SERVI10 S.A.S.', 'NIT 901.773.135-0', 'Cr 56 2810 Arroz Barato', 'Tel. 310 503 6080'],
    // Papeles del Llenadero (remisión, comprobantes y cuentas de las empresas). Lo que esté vacío no se imprime.
    servisol: {
      razon: 'SERVICOM INDUSTRIALES S.A.S.', // razón social: la misma en todos los recibos (Servisol Group es la marca)
      nit: '900.614.330-6',
      direccion: 'Barrio Arroz Barato', // la del llenadero
      telefonos: ['310 501 7944'],
    },
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = EMPRESA;
  else raiz.SERVISOL_EMPRESA = EMPRESA;
})(typeof window !== 'undefined' ? window : globalThis);
