"""Parameters of a tool read from the person's message with fixed rules; instant, free and testable."""
from datetime import date
import re
from typing import Any

from app.gimi.text import fold, period, without
from app.gimi.tool_definitions import TOOL_REGISTRY

_COMMON = ("a al ante algo con cual cuales cuando cuanta cuantas cuanto cuantos de del dame dime donde el ella ellos en es esta estan "
           "este esto favor gracias hay hola hoy la las le les lo los me mi mis muestrame necesito no nos oye para por que quien "
           "quiero quisiera saber se si su sus tengo tiene tienen un una unos unas y ya ahora puede puedes porfa porfavor gimi")
_MEMBER = frozenset((_COMMON + " busca buscame buscar socio socia socios cliente datos informacion expediente telefono numero vence vencio "
    "venci vencida membresia plan debe deuda adeudo saldo activo activa activos vigente vigencia corriente registra registrar registrame "
    "marca marcar anota anotar entrada asistencia llegada llego acceso pase check in checkin da dar dale entrar pasar ver revisa revisar "
    "cuenta estado estatus pagar algo").split())
_PRODUCT = frozenset((_COMMON + " inventario stock existencia existencias queda quedan disponible disponibles producto productos revisa revisar ver "
    "tenemos vale cuesta cuestan precio precios costo tarifa tarifas venden vende mostrador agotarse agotado agotados agotar agotan poco pocos bajo baja "
    "como van va suma sumar agrega agregar anade anadir mete meter llegaron llego surtir surte reabastece reabastecer resurtir resurte nuevo nuevas nuevos "
    "registra registrar anota reporta pieza piezas unidad unidades paquete paquetes caja cajas merma rompio rompieron roto rota rotos rotas caduco caducado "
    "caducada caducados caducadas danado danada danados danadas derramo derramaron tirar tire echo echaron perder mercancia entrada nueva "
    "actualmente almacen son estaba estaban otro otra todos todas general suplementos bebidas").split())
_PRICE = frozenset(set(_PRODUCT) | set("membresia membresias plan planes vigente vigentes promocion lista cobran cobra cobramos sale".split()))
_NUMBERS = {"un": 1, "una": 1, "uno": 1, "dos": 2, "tres": 3, "cuatro": 4, "cinco": 5, "seis": 6, "siete": 7, "ocho": 8, "nueve": 9,
            "diez": 10, "docena": 12}
_REASONS = (("caduc", "Producto caducado"), ("romp", "Producto roto"), ("rot", "Producto roto"), ("derram", "Se derramó"),
            ("danad", "Producto dañado"), ("echo a perder", "Se echó a perder"))
_CATEGORIES = (
    ("limpieza", "limpieza limpiar cloro jabon escoba trapeador detergente desinfectante pinol bolsas basura papel"),
    ("servicios", "luz internet telefono renta electricidad gas servicio recibo"),
    ("mantenimiento_cardio", "caminadora cardio bicicleta eliptica"),
    ("mantenimiento_peso", "mancuerna barra polea maquina"),
    ("mantenimiento_box", "costal box ring"),
    ("mantenimiento_piso", "piso tapete"),
    ("consumibles", "consumible garrafon vaso plumas toner hojas"),
)
_AMOUNT = re.compile(r"\$\s*(\d[\d,]*(?:\.\d{1,2})?)|\b(\d[\d,]*(?:\.\d{1,2})?)\s*(?:pesos|mxn|varos)\b|\b(\d[\d,]*(?:\.\d{1,2})?)\b", re.IGNORECASE)


def required_fields(tool_name: str) -> set[str]:
    schema = TOOL_REGISTRY[tool_name].params_schema
    return {name for name, info in schema.model_fields.items() if info.is_required()} if schema else set()


def _expense(text: str) -> dict[str, Any]:
    params: dict[str, Any] = {}
    matches = list(_AMOUNT.finditer(text))
    amount = next((m for m in matches if m.group(1) or m.group(2)), matches[0] if matches else None)
    rest = text
    if amount:
        params["amount_minor"] = round(float((amount.group(1) or amount.group(2) or amount.group(3)).replace(",", "")) * 100)
        rest = text[:amount.start()] + " " + text[amount.end():]
    rest = re.sub(r"\b(por favor|porfa|registra(?:r|me)?|anota(?:r|me)?|apunta|guarda|un|el|gastos?|gast[eé]|compramos|compr[eé]|pagu[eé]|pagamos|"
                  r"salida de (?:dinero|efectivo)|pesos|mxn)\b", " ", rest, count=0, flags=re.IGNORECASE)
    concept = re.sub(r"\s+", " ", rest).strip(" .,;:¿?¡!$")
    while (shorter := re.sub(r"^(de|del|en|por|para|que|y|a)\s+|\s+(de|del|en|por|para|y|a)$|^(de|del|en|por|para|que|y|a)$", "", concept, flags=re.IGNORECASE)) != concept:
        concept = shorter
    # Only a capitalized name counts as a person or shop: "recarga a extintores" keeps its whole concept.
    if payee := re.search(r"^(.{3,}?)\s+(?:[Pp]agad[oa]s?\s+)?(?:a|al)\s+(?:la\s+|el\s+)?([A-ZÁÉÍÓÚÑ].{1,159})$", concept):
        concept, params["payee_name"] = payee.group(1), payee.group(2)
    if len(concept) >= 3:
        params["concept"] = concept[0].upper() + concept[1:255]
        found = fold(concept)
        params["category"] = next((name for name, hints in _CATEGORIES if any(re.search(rf"\b{hint}", found) for hint in hints.split())), "general")
    return params


def _movement(text: str, waste: bool) -> dict[str, Any]:
    params: dict[str, Any] = {}
    # "1.5L" or "500ml" belong to the product name; a bare number is the quantity.
    number = re.search(r"(?<![\w.])(\d{1,6})(?![\w.]*\w)", text)
    rest = text
    if number:
        params["quantity"] = int(number.group(1))
        rest = text[:number.start()] + " " + text[number.end():]
    else:
        params["quantity"] = next((value for word, value in _NUMBERS.items() if re.search(rf"\b{word}\b", fold(text))), None)
        rest = re.sub(rf"\b({'|'.join(_NUMBERS)})\b", " ", rest, flags=re.IGNORECASE)
    params["product_name_or_code"] = without(rest, _PRODUCT) or None
    if waste:
        params["reason"] = next((reason for hint, reason in _REASONS if re.search(rf"\b{hint}", fold(text))), None)
    return params


def extract(tool_name: str, text: str, today: date) -> dict[str, Any]:
    lowered = fold(text)
    params: dict[str, Any] = {}
    if tool_name == "staff_record_expense":
        params = _expense(text)
    elif tool_name in ("staff_record_shrinkage", "staff_restock_product"):
        params = _movement(text, tool_name == "staff_record_shrinkage")
    elif tool_name in ("staff_record_checkin", "staff_lookup_member"):
        key = "query" if tool_name == "staff_lookup_member" else "member_identifier"
        params = {key: without(text, _MEMBER)[:160] or None}
    elif tool_name == "staff_inventory_stock":
        params = {"product_query": without(text, _PRODUCT)[:100] or None}
    elif tool_name == "gym_prices":
        params = {"query": without(text, _PRICE)[:160] or None}
    elif tool_name == "staff_locker_overview":
        number = re.search(r"\b(?:casillero|locker|numero)\s*(?:numero\s*|#\s*)?(\d{1,3})\b", lowered)
        params = {"locker_number": int(number.group(1)) if number else None}
    elif tool_name == "staff_expiring_members":
        params = {"when": "expired" if re.search(r"vencid|vencieron|vencio", lowered) else "expiring",
                  "days": 1 if re.search(r"\b(hoy|manana)\b", lowered) else 30 if re.search(r"\b(mes|30 dias)\b", lowered)
                  else 15 if "quincena" in lowered else 7}
    elif tool_name in ("owner_financial_overview", "owner_top_products"):
        span = period(text, today)
        if span is None and tool_name == "owner_financial_overview":
            span = (today, today)
        if span:
            params = {"from_date": span[0], "to_date": span[1]}
    elif tool_name == "owner_attendance_analytics":
        params = {"period": "yesterday" if re.search(r"\bayer\b", lowered) else "7d" if re.search(r"semana|7 dias", lowered)
                  else "30d" if re.search(r"\bmes|30 dias", lowered)
                  # One day says nothing about habits: "¿a qué hora viene más gente?" looks at the last month.
                  else "30d" if re.search(r"\bhoras?\b|\bque dias?\b|llena", lowered) and not re.search(r"\bhoy\b", lowered)
                  else "today"}
    elif tool_name in ("gym_faq_and_rules", "app_how_to"):
        params = {"query": text[:500]}
    elif tool_name == "report_problem":
        params = {"description": re.sub(r"^\W*(?:por favor\s+)?(?:reporta(?:r)?|(?:manda|env[ií]a) un reporte)\s*(?:de\s+)?(?:que\s+)?", "", text, flags=re.IGNORECASE)[:2000]}
    elif tool_name == "member_request_human_support":
        params = {"reason": text[:250]}
    elif tool_name == "member_generate_payment_link":
        params = {"purpose": "debt" if re.search(r"adeudo|deuda|saldo|debo", lowered) else "renewal"}
    return {key: value for key, value in params.items() if value is not None}
