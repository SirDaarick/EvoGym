"""Conversational Chat Orchestrator for Gimi Assistant.

Orchestrates the entire lifecycle:
1. Jev Decision Routing (System 1 fast classification)
2. Domain Dispatcher Execution (RBAC, Draft & Confirm, Domain Services)
3. OpenRouter Generative Synthesis (Warm, natural presentation to user)
"""
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
import json
import os
import re
from typing import Any
from zoneinfo import ZoneInfo

import httpx
from sqlalchemy.orm import Session

from app.db.models import Branch
from app.gimi.dispatcher import DispatchResult, DispatchStatus, GimiActor, GimiDispatcher
from app.gimi.jev_router import JevRouteDecision, JevRouter
from app.gimi.rag.search import search as rag_search
from app.gimi.tool_definitions import GimiRole, TOOL_REGISTRY
from app.settings import Settings, get_settings

FAQ_TOOL = "gym_faq_and_rules"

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


def _is_affirmative(text: str) -> bool:
    """Whole words only: "así no" contains "si" but must never confirm a sale or an expense."""
    words = set(re.findall(r"\w+", text.lower()))
    if words & {"no", "cancela", "cancelar", "cancelo", "espera", "todavía", "todavia"}:
        return False
    return bool(words & {"si", "sí", "confirmo", "adelante", "proceder", "procede", "dale", "ok", "correcto"}) or "de acuerdo" in text.lower()


def _plain_reply(result: DispatchResult) -> str:
    """User-facing text without the LLM. Several summaries are instructions for the model, not for people."""
    if result.status == DispatchStatus.AMBIGUOUS:
        return (
            "No logré identificar con claridad tu solicitud. ¿Podrías indicarme si deseas consultar tu "
            "membresía, revisar adeudos, o consultar el reglamento de EvoGym?"
        )
    if result.status == DispatchStatus.NEEDS_CONFIRMATION:
        return "Esta acción necesita tu confirmación antes de guardarse. ¿Deseas proceder? (Responde Sí para confirmar)."
    if result.status == DispatchStatus.EXECUTION_ERROR:
        return "No pude completar la acción. Revisa los datos e intenta de nuevo."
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
        self.router = router or JevRouter(api_key=os.getenv("JEV_API_KEY"))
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
                content = data["choices"][0]["message"]["content"].strip()
                content = re.sub(r"^```(?:json)?\s*", "", content, flags=re.MULTILINE)
                content = re.sub(r"\s*```$", "", content, flags=re.MULTILINE).strip()
                extracted = json.loads(content)
                if isinstance(extracted, dict):
                    return {k: v for k, v in extracted.items() if v is not None}
        except Exception:
            return {}
        return {}

    def _extract_parameters_deterministic(self, tool_name: str, text: str, today: date) -> dict[str, Any]:
        """Extract structured parameters using deterministic rules and regex fallbacks."""
        params: dict[str, Any] = {}
        lowered = text.lower()

        if tool_name == "staff_record_expense":
            amt_match = re.search(r"\b(\d+(?:\.\d+)?)\s*(?:pesos|mxn|\$)?\b", text, re.IGNORECASE)
            if amt_match:
                params["amount_minor"] = int(float(amt_match.group(1)) * 100)

            categories = (
                "consumibles", "limpieza", "mantenimiento_piso", "mantenimiento_peso",
                "mantenimiento_cardio", "mantenimiento_box", "servicios", "general"
            )
            found_cat = "general"
            for cat in categories:
                if cat in lowered:
                    found_cat = cat
                    break
            params["category"] = found_cat
            cleaned_concept = re.sub(r"\b(registra(?:r)?|gasto|de|por|\d+(?:\.\d+)?|pesos|mxn|\$)\b", "", text, flags=re.IGNORECASE).strip()
            params["concept"] = cleaned_concept if len(cleaned_concept) >= 3 else text[:100]

        elif tool_name == "staff_record_checkin":
            match = re.search(r"\b(?:socio|numero|entrada a|para|acceso a)\s+([A-Za-z0-9\s]+)", text, re.IGNORECASE)
            params["member_identifier"] = match.group(1).strip() if match else text.strip()

        elif tool_name in ("staff_record_shrinkage", "staff_restock_product"):
            qty_match = re.search(r"\b(\d+)\s*(?:unidades|piezas|pzas|botes)?\b", text, re.IGNORECASE)
            params["quantity"] = int(qty_match.group(1)) if qty_match else 1
            prod_clean = re.sub(r"\b(merma|reporta|registra|reabastece|reabastecimiento|de|\d+|piezas|unidades)\b", "", text, flags=re.IGNORECASE).strip()
            params["product_name_or_code"] = prod_clean if len(prod_clean) >= 2 else text[:80]
            params["reason"] = "Merma por bot" if tool_name == "staff_record_shrinkage" else "Reabastecimiento regular"

        elif tool_name == "staff_inventory_stock":
            cleaned = re.sub(
                r"\b(inventario|stock|cuanto|cuánto|queda|quedan|hay|de|tenemos|disponible|disponibilidad|cómo|como|está|esta|ver|revisar|el|la|los|las|productos|mostrador)\b|[¿?.,!¡]",
                "",
                text,
                flags=re.IGNORECASE,
            ).strip()
            if len(cleaned) >= 2:
                params["product_query"] = cleaned
            else:
                params["product_query"] = None

        elif tool_name == "staff_lookup_member":
            cleaned = re.sub(r"\b(busca|buscar|socio|socia|cliente|datos|de|el|la)\b", "", text, flags=re.IGNORECASE).strip()
            params["query"] = cleaned if len(cleaned) >= 1 else text.strip()

        elif tool_name == "owner_financial_overview":
            if "hoy" in lowered:
                params["from_date"] = today
                params["to_date"] = today
            elif "ayer" in lowered:
                yesterday = today - timedelta(days=1)
                params["from_date"] = yesterday
                params["to_date"] = yesterday
            elif "este mes" in lowered:
                params["from_date"] = date(today.year, today.month, 1)
                params["to_date"] = today

        elif tool_name == "owner_attendance_analytics":
            if "semana" in lowered or "7 dias" in lowered or "7 días" in lowered:
                params["period"] = "7d"
            elif "mes" in lowered or "30 dias" in lowered or "30 días" in lowered:
                params["period"] = "30d"
            else:
                params["period"] = "today"

        elif tool_name == "gym_faq_and_rules":
            params["query"] = text

        elif tool_name == "member_request_human_support":
            params["reason"] = text[:250]

        elif tool_name == "member_generate_payment_link":
            if any(w in lowered for w in ("adeudo", "deuda", "saldo", "debo")):
                params["purpose"] = "debt"
            else:
                params["purpose"] = "renewal"

        return params

    def _extract_parameters(self, tool_name: str, text: str, today: date) -> dict[str, Any]:
        """Combine LLM structured parameter extraction with deterministic fallbacks."""
        tool = TOOL_REGISTRY.get(tool_name)
        if not tool or not tool.params_schema:
            return {}

        # 1. Try LLM extraction when available
        llm_params = self._extract_parameters_with_llm(tool_name, text, today)
        if llm_params:
            return llm_params

        # 2. Fall back to deterministic regex / heuristic extraction
        return self._extract_parameters_deterministic(tool_name, text, today)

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

        # Check for explicit confirmation of a prior draft
        is_confirming = confirmed or (cached_draft is not None and _is_affirmative(clean_text))

        # 1. Jev Routing (or resume cached tool if confirming)
        if is_confirming and cached_tool:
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
            # "Hoy" is the gym's day, not the server's.
            branch = session.get(Branch, actor.branch_id) if actor.branch_id else None
            today = datetime.now(ZoneInfo((branch.timezone if branch else None) or "America/Mexico_City")).date()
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
        reply_text = self._synthesize_response(clean_text, decision, dispatch_res)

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
    ) -> str:
        api_key = self._resolve_openrouter_key()

        # Deterministic fallback when no API key is configured or offline
        if not api_key:
            return _plain_reply(dispatch_res)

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
                content = data["choices"][0]["message"]["content"]
                return content.strip()
        except Exception:
            # Graceful degradation on network/API failure
            return _plain_reply(dispatch_res)
