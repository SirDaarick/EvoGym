"""Conversational Chat Orchestrator for Gimi Assistant.

Orchestrates the entire lifecycle:
1. Jev Decision Routing (System 1 fast classification)
2. Domain Dispatcher Execution (RBAC, Draft & Confirm, Domain Services)
3. OpenRouter Generative Synthesis, only for members and for questions answered from the gym's own texts.
   Reception and the owner read the tool's exact text: faster, free, and no figure can be reworded.
"""
from contextlib import contextmanager
from dataclasses import dataclass, field
from datetime import date, datetime
import json
import os
import re
from threading import BoundedSemaphore
from typing import Any
from zoneinfo import ZoneInfo

import httpx
from pydantic import ValidationError
from sqlalchemy.orm import Session

from app.db.models import Branch
from app.errors import HttpStatusError
from app.gimi.dispatcher import DispatchResult, DispatchStatus, GimiActor, GimiDispatcher
from app.gimi.extract import extract, required_fields
from app.gimi.jev_router import JevRouteDecision, JevRouter
from app.gimi.rag.search import search as rag_search
from app.gimi.text import fold, period
from app.gimi.tool_definitions import GimiRole, TOOL_REGISTRY, validate_tool_params
from app.observability.monitor import monitor
from app.settings import Settings, get_settings

FAQ_TOOL = "gym_faq_and_rules"

# A turn keeps its database connection while the model answers, and the pool has five: leave most of them for the desk.
_AI_TURNS = BoundedSemaphore(2)


@contextmanager
def ai_turn():
    """Hold one of the few assistant turns; 503 when the others are still answering."""
    if not _AI_TURNS.acquire(timeout=5):
        raise HttpStatusError(503)
    try:
        yield
    finally:
        _AI_TURNS.release()


SYSTEM_PROMPT = """Eres Gimi, el asistente inteligente oficial de EvoGym.
Tu personalidad es profesional, cálida, concisa y orientada a la solución.
No inventes información, precios ni operaciones: básate estrictamente en el contexto y los datos verificados del sistema que recibas.
Responde de forma concisa en español neutral."""

VAULT_RULES = (
    "Reglas para esta respuesta: usa ÚNICAMENTE la información de la bóveda de conocimiento incluida arriba. "
    "Si la bóveda no responde exactamente la pregunta, dilo con claridad y sugiere preguntar en recepción. "
    "No agregues precios, horarios ni políticas que no aparezcan en la bóveda. "
    "Cuando sea útil, menciona el título del documento de la bóveda del que sale el dato."
)


@dataclass
class GimiOrchestratorResponse:
    reply_text: str
    tool_called: str
    status: DispatchStatus
    confidence: float
    needs_confirmation: bool = False
    draft_action: dict[str, Any] | None = None
    data: dict[str, Any] = field(default_factory=dict)


_NO = {"no", "cancela", "cancelar", "cancelo", "cancelalo", "espera", "todavia"}
_YES = {"si", "confirmo", "confirmar", "adelante", "proceder", "procede", "dale", "ok", "correcto", "guardalo", "hazlo"}

CAPABILITIES = {
    GimiRole.STAFF: (
        "Puedo ayudarte con:\n"
        "• Buscar a un socio: «busca a Carlos Martínez»\n"
        "• Ver quién vence o quién debe: «¿quién vence esta semana?»\n"
        "• Existencias y precios: «¿cuánta agua queda?»\n"
        "• Registrar entradas, gastos, mermas o mercancía: «registra un gasto de 200 de cloro»\n"
        "• Explicarte cómo hacer algo: «¿cómo cierro el turno?»"
    ),
    GimiRole.OWNER: (
        "Puedo ayudarte con:\n"
        "• Ventas y gastos: «¿cuánto vendimos este mes?»\n"
        "• Visitas y socios: «¿cuántas visitas hubo hoy?», «¿quién debe?»\n"
        "• Pendientes: «¿qué necesita mi atención?»\n"
        "• Inventario: «¿qué está por agotarse?», «¿qué se vende más?»\n"
        "• Registrar gastos, mermas o mercancía, y explicarte cómo hacer algo"
    ),
}


def _words(text: str) -> set[str]:
    return set(re.findall(r"\w+", fold(text)))


def _is_affirmative(text: str) -> bool:
    """Whole words only: "así no" contains "si" but must never confirm a sale or an expense."""
    words = _words(text)
    return not words & _NO and (bool(words & _YES) or "de acuerdo" in fold(text))


def _is_cancel(text: str) -> bool:
    return bool(_words(text) & _NO) and not re.search(r"\d", text)


def _small_talk(text: str, role: GimiRole) -> str | None:
    """Greetings and thanks get a short answer instead of "I did not understand"."""
    if role == GimiRole.MEMBER:
        return None
    said = fold(text).strip(" .!¡?¿")
    if re.fullmatch(r"(hola|buen(os|as)? ?(dias|tardes|noches)?|que tal|ayuda|que (puedes|sabes) hacer|en que me ayudas)( gimi)?", said):
        return CAPABILITIES[role]
    if re.fullmatch(r"(muchas )?gracias( gimi)?|perfecto|listo|excelente", said):
        return "Con gusto. Aquí estoy si necesitas algo más."
    return None


def _plain_reply(result: DispatchResult, role: GimiRole) -> str:
    """User-facing text without the LLM. Every tool summary is already written for people, except the ambiguous one."""
    if result.status == DispatchStatus.AMBIGUOUS:
        if role in CAPABILITIES:
            return "No entendí bien tu pregunta. " + CAPABILITIES[role]
        return (
            "No logré identificar con claridad tu solicitud. ¿Podrías indicarme si deseas consultar tu "
            "membresía, revisar adeudos, o consultar el reglamento de EvoGym?"
        )
    return result.summary_for_llm


class GimiOrchestrator:
    """End-to-end conversational agent coordinating Jev routing, Domain Dispatch, and OpenRouter LLM."""

    def __init__(
        self,
        router: JevRouter | None = None,
        dispatcher: GimiDispatcher | None = None,
        settings: Settings | None = None,
    ) -> None:
        self.settings = settings or get_settings()
        self.router = router or JevRouter(api_key=os.getenv("JEV_API_KEY"), settings=self.settings)
        self.dispatcher = dispatcher or GimiDispatcher()

    def _extract_parameters_with_llm(self, tool_name: str, text: str, today: date) -> dict[str, Any]:
        api_key = self._resolve_openrouter_key()
        if not api_key:
            return {}

        tool = TOOL_REGISTRY.get(tool_name)
        if not tool or not tool.params_schema:
            return {}

        schema = tool.params_schema.model_json_schema()
        day_names = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]
        day_name = day_names[today.weekday()]

        extraction_system_prompt = (
            "You are a structured parameter extractor for the EvoGym assistant.\n"
            f"Today's reference date is: {today.isoformat()} ({day_name}).\n"
            f"Tool to extract parameters for: '{tool_name}' ({tool.description}).\n"
            f"JSON schema expected:\n{json.dumps(schema, indent=2)}\n\n"
            "Rules:\n"
            "1. Output ONLY a valid JSON object matching the schema properties.\n"
            "2. Convert relative date expressions (e.g., 'ayer', 'este mes', 'octubre', 'semana pasada') to exact ISO YYYY-MM-DD dates relative to today.\n"
            "3. If amount_minor is requested and user gives currency in MXN or pesos (e.g., '$250' or '250 pesos'), convert to integer minor units (e.g. 25000).\n"
            "4. If a parameter is not specified or cannot be inferred from the user query, omit it or set to null.\n"
            "5. Do NOT include markdown code blocks (```json) or commentary. Just the raw JSON object."
        )

        headers = {
            "Authorization": f"Bearer {api_key}",
            "HTTP-Referer": "https://evogym.app",
            "X-Title": "EvoGym Gimi Assistant",
            "Content-Type": "application/json",
        }
        payload = {
            "model": self.settings.openrouter_chat_model,
            "messages": [
                {"role": "system", "content": extraction_system_prompt},
                {"role": "user", "content": text},
            ],
            "temperature": 0.0,
            "max_tokens": 250,
        }

        try:
            with httpx.Client(timeout=4.0) as client:
                res = client.post(
                    f"{self.settings.openrouter_base_url}/chat/completions",
                    json=payload,
                    headers=headers,
                )
                res.raise_for_status()
                data = res.json()
                monitor.ai(self.settings.openrouter_chat_model, ok=True, usage=data.get("usage"))
                content = data["choices"][0]["message"]["content"].strip()
                content = re.sub(r"^```(?:json)?\s*", "", content, flags=re.MULTILINE)
                content = re.sub(r"\s*```$", "", content, flags=re.MULTILINE).strip()
                extracted = json.loads(content)
                if isinstance(extracted, dict):
                    return {k: v for k, v in extracted.items() if v is not None}
        except httpx.HTTPError:
            monitor.ai(self.settings.openrouter_chat_model, ok=False)
        except Exception:
            return {}
        return {}

    def _extract_parameters(self, tool_name: str, text: str, today: date) -> dict[str, Any]:
        """Fixed rules first. The LLM only fills what they could not read, so most messages (and the names in them) never leave the gym."""
        tool = TOOL_REGISTRY.get(tool_name)
        if not tool or not tool.params_schema:
            return {}
        params = extract(tool_name, text, today)
        fields = tool.params_schema.model_fields
        unread_dates = "from_date" in fields and period(text, today) is None and re.search(r"\d|semana|mes|ano", fold(text))
        if not unread_dates and required_fields(tool_name) <= set(params):
            return params
        guessed = {k: v for k, v in self._extract_parameters_with_llm(tool_name, text, today).items() if k in fields}
        merged = {**params, **guessed} if unread_dates else {**guessed, **params}
        try:
            validate_tool_params(tool_name, merged)
            return merged
        except ValidationError:
            return params

    @staticmethod
    def _vault_answers(session: Session, actor: GimiActor, text: str) -> bool:
        tool = TOOL_REGISTRY.get(FAQ_TOOL)
        return bool(tool and actor.role in tool.allowed_roles and rag_search(session, text, limit=1))

    def _resolve_openrouter_key(self) -> str | None:
        if self.settings.openrouter_api_key:
            return self.settings.openrouter_api_key.get_secret_value()
        return os.getenv("OPENROUTER_API_KEY")

    def interact(
        self,
        session: Session,
        actor: GimiActor,
        message: str,
        confirmed: bool = False,
        cached_draft: dict[str, Any] | None = None,
        cached_tool: str | None = None,
    ) -> GimiOrchestratorResponse:
        clean_text = message.strip()

        def say(text: str) -> GimiOrchestratorResponse:
            return GimiOrchestratorResponse(reply_text=text, tool_called="none", status=DispatchStatus.SUCCESS, confidence=1.0)

        pending = cached_tool if cached_tool in TOOL_REGISTRY and cached_draft is not None else None
        if pending and not confirmed and _is_cancel(clean_text):
            return say("De acuerdo, no guardé nada.")
        if (reply := _small_talk(clean_text, actor.role)) and not pending:
            return say(reply)

        # Check for explicit confirmation of a prior draft
        is_confirming = confirmed or (cached_draft is not None and _is_affirmative(clean_text))
        if is_confirming and pending and required_fields(pending) - set(cached_draft):
            is_confirming = False  # nothing complete was shown yet, so there is nothing to confirm

        # "Hoy" is the gym's day, not the server's.
        branch = session.get(Branch, actor.branch_id) if actor.branch_id else None
        today = datetime.now(ZoneInfo((branch.timezone if branch else None) or "America/Mexico_City")).date()
        keyword = self.router.keyword_tool(clean_text, actor.role) if pending else None

        # 1. Jev Routing (or resume cached tool if confirming)
        if pending and not is_confirming and (keyword is None or keyword[0] == pending):
            # An answer to the question just asked ("300 pesos", "Carlos Martínez") completes the draft.
            decision = JevRouteDecision(tool_name=pending, confidence=1.0, is_ambiguous=False, required_threshold=0.85)
            missing = required_fields(pending) - set(cached_draft)
            text_fields = missing - {"amount_minor", "quantity"}
            found = extract(pending, clean_text, today)
            if len(text_fields) == 1 and not found.keys() & text_fields:
                found[text_fields.pop()] = clean_text
            usable = missing | ({"category"} if "concept" in missing else set()) if missing else {"amount_minor", "quantity"}
            raw_params = {**cached_draft, **{k: v for k, v in found.items() if k in usable}}
        elif is_confirming and cached_tool:
            decision = JevRouteDecision(
                tool_name=cached_tool,
                confidence=1.0,
                is_ambiguous=False,
                required_threshold=0.85,
            )
            raw_params = cached_draft or {}
        else:
            decision = self.router.route_intent(clean_text, role=actor.role)
            if decision.tool_name == "unrecognized_intent" and self._vault_answers(session, actor, clean_text):
                # The router only knows keywords; the vault may still hold the answer, so ask it before giving up.
                decision = JevRouteDecision(
                    tool_name=FAQ_TOOL,
                    confidence=self.router.query_threshold,
                    is_ambiguous=False,
                    required_threshold=self.router.query_threshold,
                    explanation="Knowledge vault fallback.",
                )
            raw_params = self._extract_parameters(decision.tool_name, clean_text, today)

        # 2. Execution Dispatcher
        dispatch_res = self.dispatcher.dispatch(
            session=session,
            decision=decision,
            actor=actor,
            raw_params=raw_params,
            confirmed=is_confirming,
        )

        # 3. Conversational Synthesis via OpenRouter
        reply_text = self._synthesize_response(clean_text, decision, dispatch_res, actor.role)

        return GimiOrchestratorResponse(
            reply_text=reply_text,
            tool_called=dispatch_res.tool_name,
            status=dispatch_res.status,
            confidence=decision.confidence,
            needs_confirmation=(dispatch_res.status == DispatchStatus.NEEDS_CONFIRMATION),
            draft_action=dispatch_res.draft_action,
            data=dispatch_res.data,
        )

    def _synthesize_response(
        self,
        user_message: str,
        decision: JevRouteDecision,
        dispatch_res: DispatchResult,
        role: GimiRole = GimiRole.MEMBER,
    ) -> str:
        api_key = self._resolve_openrouter_key()

        wants_prose = role == GimiRole.MEMBER or dispatch_res.tool_name == FAQ_TOOL
        if not api_key or not wants_prose or dispatch_res.status not in (DispatchStatus.SUCCESS, DispatchStatus.AMBIGUOUS):
            return _plain_reply(dispatch_res, role)

        # Call OpenRouter LLM for natural, formatted response
        messages = [
            {"role": "system", "content": SYSTEM_PROMPT},
            {
                "role": "user",
                "content": (
                    f"Mensaje del usuario: \"{user_message}\"\n\n"
                    f"Estatus del sistema: {dispatch_res.status.value}\n"
                    f"Herramienta ejecutada: {dispatch_res.tool_name}\n"
                    f"Resumen verificado del sistema:\n{dispatch_res.summary_for_llm}\n\n"
                    "Redacta una respuesta natural, profesional y concisa dirigida al usuario respondiendo exactamente "
                    "a su mensaje a partir del resumen verificado."
                    + (f"\n\n{VAULT_RULES}" if dispatch_res.tool_name == FAQ_TOOL else "")
                ),
            },
        ]

        headers = {
            "Authorization": f"Bearer {api_key}",
            "HTTP-Referer": "https://evogym.app",
            "X-Title": "EvoGym Gimi Assistant",
            "Content-Type": "application/json",
        }
        payload = {
            "model": self.settings.openrouter_chat_model,
            "messages": messages,
            "temperature": 0.2,
            "max_tokens": 400,
        }

        try:
            with httpx.Client(timeout=6.0) as client:
                res = client.post(
                    f"{self.settings.openrouter_base_url}/chat/completions",
                    json=payload,
                    headers=headers,
                )
                res.raise_for_status()
                data = res.json()
                monitor.ai(self.settings.openrouter_chat_model, ok=True, usage=data.get("usage"))
                return data["choices"][0]["message"]["content"].strip() or _plain_reply(dispatch_res, role)
        except Exception:
            # Graceful degradation on network/API failure
            monitor.ai(self.settings.openrouter_chat_model, ok=False)
            return _plain_reply(dispatch_res, role)
