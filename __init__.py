from typing_extensions import override
from comfy_api.latest import ComfyExtension, io as comfyio
from server import PromptServer
from aiohttp import web
from . import Debugger

WEB_DIRECTORY = "./js"

@PromptServer.instance.routes.get("/custom_nodes/debugger-comfyui/node/{node_id}")
async def get_node_info(request):
    node_id = request.match_info.get('node_id')
    get_all = True if request.rel_url.query.get('all') else False
    get_all_attr = request.rel_url.query.get('depth', None)
    node_ids = node_id.split(",")

    (outputs, messages) = await Debugger.get_node_infos(node_ids, get_all, get_all_attr)

#    if outputs is None:
#        return web.json_response({
#                "ok": False,
#                "mess": message,
#            })
#    else:
    return web.json_response({
        "outputs": outputs,
        "messages": messages,
        })

class DebuggerExtension(ComfyExtension):
    @override
    async def get_node_list(self) -> list[type[comfyio.ComfyNode]]:
        return [
        ]


async def comfy_entrypoint() -> DebuggerExtension:  # ComfyUI calls this to load your extension and its nodes.
    return DebuggerExtension()
