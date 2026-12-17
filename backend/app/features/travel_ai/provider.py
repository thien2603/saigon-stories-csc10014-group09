"""FIT HCMUS OpenAI-compatible transport. Secrets never enter model messages."""
import json
import os
import re
from pathlib import Path

import httpx

from app.core.errors import AppError

LOCAL_CONFIG = Path(__file__).resolve().parents[3] / '.env.local'


def configuration():
    values = {}
    if LOCAL_CONFIG.is_file():
        for line in LOCAL_CONFIG.read_text(encoding='utf-8-sig').splitlines():
            key, separator, value = line.partition('=')
            if separator and key.strip() in ('FITAI_API_KEY', 'FITAI_BASE_URL', 'FITAI_MODEL'):
                values[key.strip()] = value.strip().strip('"\'')
    def setting(key, default=''):
        return os.environ.get(key, values.get(key, default)).strip()
    return setting('FITAI_API_KEY'), setting('FITAI_BASE_URL', 'https://api-fit.hcmus.edu.vn/v1').rstrip('/'), setting('FITAI_MODEL', 'Qwen-27B')


class FitAI:
    def status(self):
        key, _, model = configuration()
        return {'configured': bool(key), 'model': model, 'provider': 'FIT HCMUS'}

    async def complete(self, messages, max_tokens=1600):
        key, base, model = configuration()
        if not key:
            raise AppError('Chưa cấu hình FITAI_API_KEY trên backend.', status_code=503, code='ai_not_configured')
        try:
            async with httpx.AsyncClient(timeout=httpx.Timeout(90, connect=10), follow_redirects=False) as client:
                response = await client.post(base + '/chat/completions',
                                             headers={'Authorization': 'Bearer ' + key},
                                             json={'model': model, 'messages': messages, 'temperature': .1, 'max_tokens': max_tokens, 'stream': False})
            if response.status_code in (401,403):
                raise AppError('Dịch vụ AI từ chối xác thực. Kiểm tra key hoặc quyền dùng model trên backend.', status_code=502, code='ai_auth_failed')
            if response.status_code == 429:
                raise AppError('Dịch vụ AI đang giới hạn lượt gọi. Vui lòng thử lại sau.', status_code=503, code='ai_rate_limited')
            response.raise_for_status()
            body = response.json()
            choice = body['choices'][0]
            if choice.get('finish_reason') == 'length':
                raise ValueError('Truncated completion')
            content = choice['message']['content']
            if not isinstance(content, str) or not content.strip() or len(content) > 16000:
                raise ValueError('Invalid completion')
            return content
        except httpx.TimeoutException as exc:
            raise AppError('AI phản hồi quá lâu. Hãy thử yêu cầu ngắn hơn; lịch cũ vẫn được giữ.', status_code=504, code='ai_timeout') from exc
        except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError) as exc:
            raise AppError('Chưa nhận được phản hồi AI hợp lệ. Hãy thử lại; lịch cũ vẫn được giữ.', status_code=502, code='ai_provider_error') from exc

    async def structured(self, system, payload, contract):
        instruction = system + '\nReturn ONLY one JSON object matching this schema. Keep message concise (at most 100 words). Do not use markdown.\n' + json.dumps(contract.model_json_schema(), ensure_ascii=False,separators=(',',':'))
        text = await self.complete([{'role':'system','content':instruction}, {'role':'user','content':json.dumps(payload,ensure_ascii=False,separators=(',',':'))}])
        # Some compatible models emit a separate reasoning block or a fenced JSON object.
        text = re.sub(r'<think>.*?</think>', '', text, flags=re.S).strip()
        if text.startswith('```'):
            text = re.sub(r'^```(?:json)?\s*|\s*```$', '', text).strip()
        try:
            return contract.model_validate_json(text)
        except ValueError as exc:
            raise AppError('AI trả kết quả chưa đúng cấu trúc yêu cầu. Chưa có thay đổi nào được áp dụng; hãy thử lại.', status_code=502, code='ai_invalid_output') from exc


def get_ai_provider():
    return FitAI()
