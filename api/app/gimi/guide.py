"""Step-by-step answers to "how do I…" questions. Screen and button names must match the interface."""
from app.gimi.text import words
from app.gimi.tool_definitions import GimiRole

# (words that identify the topic, title, steps, roles). Earlier entries win ties.
_BOTH = {GimiRole.STAFF, GimiRole.OWNER}
_GUIDES = [
    ("abrir apertura turno caja fondo", "Abrir turno", [
        "Entra a Turno y elige Abrir turno.", "Cuenta los billetes y monedas con los que empieza la caja.",
        "Cuenta los productos del mostrador; si algo no coincide, escribe el motivo.", "Revisa el resumen y confirma."], _BOTH),
    ("cerrar cierre corte turno caja", "Cerrar turno", [
        "Entra a Turno y elige Cerrar turno.", "Cuenta el efectivo de la caja y los productos.",
        "Si hay diferencia, escribe qué pasó.", "Confirma el cierre. Después ya no se puede cambiar."], _BOTH),
    ("cobrar vender venta membresia renovar renovacion plan mensualidad", "Cobrar o renovar una membresía", [
        "Entra a Socios y busca a la persona. Si es nueva, usa Nuevo socio.", "Elige Vender membresía o Renovar plan.",
        "Elige el plan y la forma de pago.", "Confirma el cobro. Necesitas tener un turno abierto."], _BOTH),
    ("cobrar vender venta producto suplemento bebida agua", "Vender un producto", [
        "En Inicio, agrega los productos a Compra actual.", "Elige al socio si la compra es a su nombre.",
        "Elige Efectivo, Tarjeta o Transferencia y confirma."], {GimiRole.STAFF}),
    ("nuevo registrar agregar alta socio cliente persona", "Registrar a un socio nuevo", [
        "Entra a Socios y elige Nuevo socio.", "Escribe su nombre y teléfono.", "Guarda con Registrar socio y después cóbrale su membresía."], _BOTH),
    ("registrar entrada acceso asistencia llegada socio pase", "Registrar la entrada de un socio", [
        "Busca al socio en Socios.", "Elige Registrar entrada.", "Si debe dinero, el sistema te avisa antes de dejarlo pasar.",
        "También puedes pedírmelo: «registra la entrada de» y su nombre."], _BOTH),
    ("gasto registrar salida efectivo pagar proveedor", "Registrar un gasto", [
        "En Inicio, elige Gasto.", "Escribe cuánto fue, en qué se usó y a quién se le pagó.", "Guarda. Se descuenta de la caja del turno.",
        "También puedes pedírmelo: «registra un gasto de 200 de cloro»."], {GimiRole.STAFF}),
    ("gasto registrar negocio", "Registrar un gasto del negocio", [
        "Entra a Finanzas y abre Gastos.", "Registra el monto, la categoría y a quién se le pagó.",
        "También puedes pedírmelo: «registra un gasto de 200 de cloro»."], {GimiRole.OWNER}),
    ("merma danado roto caducado tirar producto", "Registrar una merma", [
        "En Inicio, elige Merma.", "Elige el producto, la cantidad y el motivo.", "Guarda. Se resta del inventario."], {GimiRole.STAFF}),
    ("devolucion devolver reembolso regresar producto", "Hacer una devolución", [
        "En Inicio, elige Devoluciones.", "Busca al socio y elige el producto que compró hoy.", "Escribe el motivo y confirma el reembolso."], {GimiRole.STAFF}),
    ("rentar casillero locker liberar asignar", "Rentar un casillero", [
        "En Inicio, elige Casilleros.", "Elige uno disponible y busca al socio.", "Elige la forma de pago y confirma.",
        "Para liberarlo o renovarlo, elige el mismo casillero."], {GimiRole.STAFF}),
    ("rentar guante devolver", "Rentar guantes", [
        "En Inicio, elige Guantes.", "Elige un par disponible y busca al socio.", "Confirma el cobro.", "Cuando los regrese, marca la devolución ahí mismo."], {GimiRole.STAFF}),
    ("abonar adeudo deuda debe pago saldo", "Cobrar un adeudo", [
        "Entra a Socios y busca a la persona.", "Elige Abonar a la deuda.", "Escribe cuánto paga y confirma."], _BOTH),
    ("inventario mercancia surtir compra proveedor llego stock agregar producto", "Sumar mercancía al inventario", [
        "Entra a Inventario.", "Elige el producto y registra cuántas piezas llegaron.",
        "También puedes pedírmelo: «llegaron 12 aguas»."], _BOTH),
    ("marcar entrada salida personal checar asistencia turno trabajo", "Marcar tu entrada o salida", [
        "Entra a Personal.", "Busca tu nombre y marca tu entrada o tu salida."], {GimiRole.STAFF}),
    ("subir documento archivo manual", "Subir un documento", [
        "Entra a Documentos y elige Subir documento.", "Elige el archivo y escribe un nombre claro.", "Guarda. Recepción lo verá al momento."], {GimiRole.OWNER}),
    ("ver documento archivo manual formato", "Ver un documento", ["Entra a Documentos.", "Elige el que necesitas para abrirlo."], {GimiRole.STAFF}),
    ("transferencia confirmar revisar comprobante", "Confirmar una transferencia", [
        "Entra a Finanzas y abre los cobros.", "Busca la transferencia pendiente y compárala con tu banco.", "Confírmala solo si el dinero ya llegó."], {GimiRole.OWNER}),
    ("plan precio cambiar crear promocion", "Cambiar o crear un plan", [
        "Entra a Planes.", "Elige el plan o crea uno nuevo.", "Guarda los cambios. Lo que ya se vendió no cambia."], {GimiRole.OWNER}),
    ("permiso celular telefono clave acceso recepcion autorizar", "Dar acceso a recepción", [
        "Abre Permisos, abajo en el menú.", "Elige a la persona y sigue los pasos para su clave o su celular."], {GimiRole.OWNER}),
    ("problema falla error reporte ayuda soporte", "Reportar un problema", [
        "Abre Reportar un problema, abajo en el menú.", "Cuenta qué estabas haciendo y qué pasó.", "Envíalo. La respuesta aparece ahí mismo."], _BOTH),
]


def _score(query: str, topic: str) -> int:
    asked = {w for w in words(query) if len(w) > 2}
    # Verb endings vary ("abro", "abrir", "abre"), so the first letters decide.
    return sum(any(word[:4] == known[:4] for word in asked) for known in words(topic))


def guide_for(query: str, role: GimiRole) -> tuple[str, list[str]]:
    options = [(topic, title, steps) for topic, title, steps, roles in _GUIDES if role in roles]
    best = max(options, key=lambda item: _score(query, item[0]))
    if _score(query, best[0]) == 0:
        return "Puedo explicarte paso a paso", [title for _, title, _ in options]
    return best[1], best[2]
