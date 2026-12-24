/* Servisol Group · Servi 10: los dos tipos de empleado (supabase/85-servi10-gerente.sql)
   - Bombero: entra en el cuadro y se le pagan sueldo, recargos y horas extra.
   - Gerente: sueldo fijo. No entra en el cuadro ni en la asignación automática. De sus casillas solo cuentan
     vacaciones, incapacidades y permisos, que se registran en Personal.
   El tipo no da permiso de entrar: eso sale de Usuarios. Sin página: se prueba con node --test pruebas/ */
(() => {
  'use strict';
  const TIPOS = { bombero: 'Bombero', gerente: 'Gerente' };
  const AUSENCIAS = ['VAC', 'INC', 'PER', 'NR'];
  const esGerente = (b) => b?.tipo === 'gerente';
  // A quién se le ponen turnos
  const paraTurnos = (lista) => lista.filter((b) => b.activo && !esGerente(b));
  // Quién se ve en el cuadro de unos días; casilla(id, fecha). Un gerente solo si alcanzó a tener turnos (antes era bombero)
  const enCuadro = (lista, dias, casilla) => lista.filter((b) => (esGerente(b)
    ? dias.some((f) => casilla(b.id, f)?.turno_id)
    : b.activo || dias.some((f) => casilla(b.id, f))));
  // La casilla que cuenta para la nómina
  const casillaNomina = (b, c) => (c && (!esGerente(b) || AUSENCIAS.includes(c.novedad)) ? c : null);
  // En Personal y en Nómina los gerentes van de primeros; los demás quedan en el orden que traían
  const gerentesPrimero = (lista) => [...lista.filter(esGerente), ...lista.filter((b) => !esGerente(b))];
  const api = { TIPOS, esGerente, gerentesPrimero, paraTurnos, enCuadro, casillaNomina };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else window.S10Personal = api;
})();
