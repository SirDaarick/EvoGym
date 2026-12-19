"""Jev Decision Model router integration for Gimi Assistant.

Uses TypeSafe AI's Jev (System 1 calibrated decision model) to route user messages
to the exact allowlisted tool based on the caller's role. Applies asymmetric
thresholds (Queries: 0.68 vs Commands: 0.85) and confidence delta margin checks.
"""
from dataclasses import dataclass
import os
import re
from typing import Any
import httpx

from app.gimi.text import fold
from app.gimi.tool_definitions import GimiRole, TOOL_REGISTRY, ToolKind, get_jev_choices_for_role
from app.observability.monitor import monitor

DEFAULT_QUERY_THRESHOLD = 0.68
DEFAULT_COMMAND_THRESHOLD = 0.85
DEFAULT_MIN_DELTA = 0.15


def _mentions(text: str, words: tuple[str, ...]) -> bool:
    """Keyword must start a word: 'roto' must not fire on 'protocolo', nor 'venta' on 'eventual'."""
    return any(re.search(rf"(?<!\w){re.escape(w)}", text) for w in words)


_QUESTION = re.compile(r"^\W*(cuant|cual|que |quien|donde|cuando|hay |hubo |como van|como va )")
_HOW = re.compile(r"\b(como|donde|que hago para|pasos para|ayudame a)\s+(?:se\s+|le\s+|lo\s+|la\s+|puedo\s+|debo\s+|hay que\s+)*"
                  r"(registr|cobr|abr|cierr|cerr|hag|hac|agreg|cambi|renuev|renov|rent|devuelv|devolv|cancel|sub|edit|vend|entreg|dar|doy|"
                  r"ingres|report|busc|abon|marc|sum|cre|pon|us|confirm|veo|ver )")

# Staff and owner intents, in order: the first match wins. Commands never fire on a question.
_COMMANDS = (
    ("report_problem", r"\b(reporta|reportar|manda un reporte|envia un reporte)\b.*|\bno (sirve|funciona)\b.*\b(sistema|pantalla|boton|pagina|app)\b"),
    ("staff_record_shrinkage", r"\b(merma|caduc|rot[oa]|rompi|derram|tirar|danad|se echo a perder)"),
    ("staff_restock_product", r"\b(surtir|surte|llegaron|llego mercancia|reabastec|resurt|nuevo stock|(suma|agrega|anade|anadir|mete)\b.*\binventario)"),
    ("staff_record_expense", r"\b(gasto|gaste|compramos|compre|pague|pagamos|salida de (dinero|efectivo))\b"),
    ("staff_record_checkin", r"\b(check ?in|(registr\w*|marca\w*|anota\w*|dale|dar|da)\b.*\b(entrada|asistencia|llegada|acceso|pase)|llego el socio|llego la socia|pase de)\b"),
)
_QUERIES = (
    ("owner_top_products", r"\b(mas vendid|se vende mas|mas se vend|producto estrella)"),
    ("staff_debtors", r"\b(quien(es)? (me |nos )?deb|deudor|adeudos|quienes tienen (adeudo|deuda)|deben|por cobrar|cartera)"),
    ("staff_expiring_members", r"\b(por vencer|vencen|venceran|estan vencid|(quien|cuant|que socio|que membresia|lista)\w*\b.*\b(venc|renov))"),
    ("staff_locker_overview", r"\b(casiller|locker|guante)"),
    ("staff_lookup_member", r"\b(busca|buscame|buscar|expediente|telefono de|datos de|informacion de|quien es|numero de socio|"
                            r"(cuando|ya) (se )?(le )?(vence|vencio)|cuanto debe|(saldo|adeudo|membresia|plan|vigencia|deuda) de(l)? |"
                            r"debe (algo )?[a-z]+|esta (activ|vencid|al corriente)\w* |puede (entrar|pasar))"),
    ("owner_attendance_analytics", r"\b(hora pico|se llena|aforo|ocupacion|visita|asistencia|afluencia|gente|personas|entradas|entraron|vinieron)"),
    ("owner_members_summary", r"\b(cuant\w* (socio|client|miembro|membresia|persona)|socios (activ|nuev|vencid|total)|base de socios|retencion|"
                              r"(como van|resumen de|metricas de)\b.*\b(socio|client|miembro|membresia))"),
    ("gym_prices", r"\b(precio|cuest|costo|tarifa|cuanto vale|a como|en cuanto)"),
    ("owner_financial_overview", r"\b(corte|finanz|ingres|vent|vend|cobr|factur|gananc|utilidad|dinero|gast|egres)"),
    ("owner_active_alerts", r"\b(alerta|discrepancia|urgente|pendiente|problema|diferencia|atencion)"),
    ("staff_inventory_stock", r"\b(inventario|stock|existencia|queda|agot|producto|suplement|bebida|cuant\w* .*\b(hay|tenemos)|hay )"),
    ("gym_faq_and_rules", r"\b(horario|reglament|regla|toalla|clase|politica|promo|abre|cierra|permit)"),
)


@dataclass(frozen=True)
class JevRouteDecision:
    tool_name: str
    confidence: float
    is_ambiguous: bool
    required_threshold: float
    runner_up_name: str | None = None
    runner_up_confidence: float | None = None
    delta: float | None = None
    explanation: str | None = None


_MEMBER_INTENTS = (
    ("member_generate_payment_link", 0.94, ("link de pago", "link para pagar", "pagar en linea", "renovar en linea",
        "mandame el link", "enlace de pago", "pagar membresia", "link spei", "link tarjeta")),
    ("member_membership_status", 0.75, ("membresia", "vence", "vigencia", "mi plan", "cuando se me acaba")),
    ("member_pending_balance", 0.78, ("debo", "saldo", "adeudo", "deuda")),
    ("member_locker_status", 0.74, ("casillero", "locker", "mi candado")),
    ("gym_faq_and_rules", 0.72, ("horario", "reglamento", "toalla", "clases")),
    ("gym_prices", 0.90, ("precio", "cuanto cuesta", "costo", "tarifa", "mensualidad")),
    ("member_request_human_support", 0.95, ("humano", "persona", "asesor", "recepcionista", "recepcion",
        "hablar con alguien", "comunicame", "queja", "reclamo", "gerente")),
)


class JevRouter:
    """Client for routing user messages using Jev's System 1 Decision Model with asymmetric risk thresholds."""

    def __init__(
        self,
        api_key: str | None = None,
        base_url: str = "https://api.typesafe.ai/v1",
        query_threshold: float = DEFAULT_QUERY_THRESHOLD,
        command_threshold: float = DEFAULT_COMMAND_THRESHOLD,
        min_delta: float = DEFAULT_MIN_DELTA,
        settings=None,
    ) -> None:
        self.api_key = api_key or os.getenv("JEV_API_KEY")
        self.settings = settings
        self.base_url = base_url.rstrip("/")
        self.query_threshold = query_threshold
        self.command_threshold = command_threshold
        self.min_delta = min_delta

    def get_threshold_for_tool(self, tool_name: str) -> float:
        """Asymmetric threshold: Commands (mutations) require 0.85, Queries (reads) require 0.68."""
        tool = TOOL_REGISTRY.get(tool_name)
        if tool and tool.kind == ToolKind.COMMAND:
            return self.command_threshold
        return self.query_threshold

    def route_intent(
        self,
        message: str,
        role: GimiRole,
    ) -> JevRouteDecision:
        """Route an incoming message to a registered tool for the specified role.

        If no JEV_API_KEY is configured in the environment, it uses a local
        deterministic classifier with calibrated scores so unit tests and offline environments work seamlessly.
        """
        choices = get_jev_choices_for_role(role)
        allowed_values = [c["value"] for c in choices]

        # 1. Live Jev API call when credentials exist
        if self.api_key:
            return self._call_jev_api(message, choices)

        # 2. Deterministic local evaluator (fallback / local dev)
        return self._local_evaluate(message, role, allowed_values)

    def _call_jev_api(
        self,
        message: str,
        choices: list[dict[str, str]],
    ) -> JevRouteDecision:
        headers = {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
        }
        payload = {
            "state": message,
            "questions": {
                "intent": {
                    "type": "choice",
                    "options": choices,
                }
            },
        }

        try:
            with httpx.Client(timeout=3.0) as client:
                res = client.post(f"{self.base_url}/evaluate", json=payload, headers=headers)
                res.raise_for_status()
                data = res.json()

            answer = data.get("answers", {}).get("intent", {})
            choice = answer.get("choice", "unrecognized_intent")
            confidence = float(answer.get("confidence", 0.0))

            runner_up_name = answer.get("runner_up")
            runner_up_conf = float(answer.get("runner_up_confidence", 0.0)) if runner_up_name else None
            delta = (confidence - runner_up_conf) if runner_up_conf is not None else None

            required_thresh = self.get_threshold_for_tool(choice)
            is_below_thresh = confidence < required_thresh
            is_tie = (delta is not None and delta < self.min_delta)
            is_unrecognized = choice == "unrecognized_intent"

            return JevRouteDecision(
                tool_name=choice,
                confidence=confidence,
                is_ambiguous=(is_below_thresh or is_tie or is_unrecognized),
                required_threshold=required_thresh,
                runner_up_name=runner_up_name,
                runner_up_confidence=runner_up_conf,
                delta=delta,
                explanation=answer.get("explanation"),
            )
        except Exception:
            # On network or API failure, flag as ambiguous for graceful degradation
            return JevRouteDecision(
                tool_name="unrecognized_intent",
                confidence=0.0,
                is_ambiguous=True,
                required_threshold=self.query_threshold,
                explanation="Jev API unavailable or timed out.",
            )

    def keyword_tool(self, message: str, role: GimiRole) -> tuple[str, float] | None:
        """Deterministic match. Staff words point to staff tools, member words to the member's own data."""
        text = fold(message).strip()
        if role == GimiRole.MEMBER:
            return next(((name, conf) for name, conf, words in _MEMBER_INTENTS if _mentions(text, words)), None)
        if _HOW.search(text):
            return "app_how_to", 0.95
        if not _QUESTION.search(text):
            for name, pattern in _COMMANDS:
                if re.search(pattern, text):
                    return name, 0.95
        for name, pattern in _QUERIES:
            if re.search(pattern, text):
                return name, 0.93
        return None

    def _local_evaluate(
        self,
        message: str,
        role: GimiRole,
        allowed_values: list[str],
    ) -> JevRouteDecision:
        """Keywords first (instant and free); the language model only classifies what they do not recognize."""
        match = self.keyword_tool(message, role)
        if match is not None:
            choice, conf = match
            conf = conf if choice in allowed_values else 0.0
            req_thresh = self.get_threshold_for_tool(choice)
            return JevRouteDecision(choice, conf, conf < req_thresh, req_thresh)

        # OpenRouter fallback classification if API key is present
        configured = getattr(self.settings, "openrouter_api_key", None)
        openrouter_key = configured.get_secret_value() if configured else os.getenv("OPENROUTER_API_KEY")
        if openrouter_key and allowed_values:
            or_choice = self._classify_with_openrouter(message, allowed_values, openrouter_key)
            if or_choice and or_choice in allowed_values and or_choice != "unrecognized_intent":
                req_thresh = self.get_threshold_for_tool(or_choice)
                return JevRouteDecision(
                    tool_name=or_choice,
                    confidence=0.88,
                    is_ambiguous=False,
                    required_threshold=req_thresh,
                    explanation="Classified via OpenRouter fallback model.",
                )

        # Low confidence fallback
        req_thresh = self.query_threshold
        return JevRouteDecision(
            tool_name="unrecognized_intent",
            confidence=0.35,
            is_ambiguous=True,
            required_threshold=req_thresh,
            explanation="No matching intent detected with high confidence.",
        )

    def _classify_with_openrouter(self, message: str, allowed_values: list[str], api_key: str) -> str | None:
        headers = {
            "Authorization": f"Bearer {api_key}",
            "HTTP-Referer": "https://evogym.app",
            "X-Title": "EvoGym Jev Classifier",
            "Content-Type": "application/json",
        }
        prompt = (
            f"Classify the following user message for a gym management app into EXACTLY ONE of the allowed tools:\n"
            + "\n".join(f"- {name}: {TOOL_REGISTRY[name].description}" for name in allowed_values if name in TOOL_REGISTRY)
            + f"\n\n"
            f"If it doesn't match any tool, respond with 'unrecognized_intent'.\n"
            f"Respond with ONLY the exact tool name, nothing else."
        )
        model = getattr(self.settings, "openrouter_chat_model", "google/gemini-2.5-flash")
        base_url = getattr(self.settings, "openrouter_base_url", "https://openrouter.ai/api/v1")
        payload = {
            "model": model,
            "messages": [
                {"role": "system", "content": prompt},
                {"role": "user", "content": message},
            ],
            "temperature": 0.0,
            "max_tokens": 30,
        }
        try:
            with httpx.Client(timeout=3.0) as client:
                res = client.post(f"{base_url}/chat/completions", json=payload, headers=headers)
                if res.status_code == 200:
                    body = res.json()
                    monitor.ai(model, ok=True, usage=body.get("usage"))
                    tool = body["choices"][0]["message"]["content"].strip().strip("\"'`")
                    return tool if tool in allowed_values else None
                monitor.ai(model, ok=False)
        except Exception:
            monitor.ai(model, ok=False)
        return None
