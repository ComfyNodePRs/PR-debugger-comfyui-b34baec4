import torchaudio
import base64
import comfy
from PIL import Image
import io
import torch
import tempfile
import os
import inspect
import logging
from collections import UserDict, UserList

from execution import (
    PromptExecutor,
)

current_caches = None


old_execute = PromptExecutor.execute_async


async def new_execute_async(self, *args, **kwargs):
    global current_caches

    current_caches = self.caches

    return await old_execute(self, *args, **kwargs)

PromptExecutor.execute_async = new_execute_async



def tensor2png(tensor):
    # 1. Move tensor to CPU and remove batch dimension if it exists (e.g., [1, C, H, W] -> [C, H, W])
    if tensor.dim() == 4:
        tensor = tensor.squeeze(0)

    
    img_array = (tensor.clamp(0, 1).numpy() * 255).astype('uint8')
    image = Image.fromarray(img_array)
    
    # 5. Save to memory buffer as PNG
    buffered = io.BytesIO()
    image.save(buffered, format="PNG")
    
    # 6. Encode to base64 string
    return base64.b64encode(buffered.getvalue()).decode("utf-8")


def tensor2wav(audio):
    # 1. Dummy audio tensor (shape: [channels, length], range: -1.0 to 1.0)
    sample_rate = audio["sample_rate"]
    tensor = audio["waveform"][0,]

    with tempfile.NamedTemporaryFile(suffix=".mp3", delete=False) as tmp_file:
        torchaudio.save(tmp_file.name, tensor, sample_rate, format="mp3")
        
        # Read the file bytes and encode to base64
        tmp_file.seek(0)
        mp3_bytes = tmp_file.read()
        tmp_file.close()
        os.unlink(tmp_file.name)
        return base64.b64encode(mp3_bytes).decode("utf-8")


class SerializeAttributes:
    PRIMITIVES = (int, float, str, bool, type(None))

    def __init__(self, get_all=False, max_depth=2):
        self.get_all = get_all
        self.max_depth = max_depth
        self.max_str=256

    def primitive_or_class(self,data):
        if self.isfunction(data):
            return None
        if isinstance(data, SerializeAttributes.PRIMITIVES):
            return data
        else:
            s = str(data)
            if len(s) >= self.max_str:
                return f"{s[:self.max_str]} ..."
            return s

    def serialize_list(self, data, depth):        
        newList = []
        for item in data:
            if self.isfunction(item):
                pass
            else:
                newList.append(self.object_to_dict_recursive(item, depth+1))

        return newList

    def add_cached_patcher_init(self, r, data):
        if( 
            hasattr(data,"patcher") and 
            hasattr(data.patcher,"cached_patcher_init") and 
            data.patcher.cached_patcher_init and 
            len(data.patcher.cached_patcher_init)>1 and 
            len(data.patcher.cached_patcher_init[1])>0
        ):
            r["__patcher.cached_patcher_init"]= self.object_to_dict_recursive(data.patcher.cached_patcher_init[1][0],0)

    def object_to_dict_recursive0(self, data):
        if isinstance(data, torch.Tensor):
            return {
                "shape": list(data.shape),
                "__classname__": type(data).__name__,
                }
        elif isinstance(data, comfy.model_patcher.ModelPatcher):
            r = self.object_to_dict_recursive(data, 0)
            if data.model and hasattr(data.model,"model_config") and data.model.model_config:
                r["__model_type"] =type(data.model.model_config).__name__
            
            if data.cached_patcher_init and isinstance(data.cached_patcher_init,list) and len(data.cached_patcher_init)>1:
                r["__cached_patcher_init"]= self.serialize_list(data.cached_patcher_init[1], 0)
            
            return r
        elif isinstance(data, comfy.sd.CLIP):
            r= self.object_to_dict_recursive(data,0) 
            self.add_cached_patcher_init(r, data)
            return r
        elif isinstance(data, comfy.sd.VAE):
            r= self.object_to_dict_recursive(data,0) 
            self.add_cached_patcher_init(r, data)
            return r
        else:
            return self.object_to_dict_recursive(data,0)

    def isfunction(self, value):
        return inspect.ismethod(value) or inspect.isfunction(value) or inspect.isbuiltin(value)

    def object_to_dict_recursive(self, data, depth):
        if depth >= self.max_depth:
            if isinstance(data, dict) or isinstance(data, UserDict):
                if len(data.keys())==0:
                    return None
            return self.primitive_or_class(data)

        # If the item is a list, recursively process its contents
        if isinstance(data, list) or isinstance(data, tuple) or isinstance(data, UserList):
            return self.serialize_list(data, depth+1)
        # If the item is a dictionary, recursively process its values
        elif isinstance(data, dict) or isinstance(data, UserDict):
            obj = {}
            for key, value in data.items():
                if isinstance(key,str):
                    v = self.object_to_dict_recursive(value, depth+1)
                    if v is not None:
                        obj[key]=v
            if len(obj.keys()) == 0:
                return None
            return obj
        elif isinstance(data, SerializeAttributes.PRIMITIVES):
            return data
        elif isinstance(data, (bytes)):
            return self.primitive_or_class(data)
        else:
            # What is this?
            try:
                if self.isfunction(data):
                    return None
                obj = {}
                for name in [ n for n in dir(data) if not n.startswith("_")]:
                    try:
                        value = getattr(data, name)
                    except Exception:
                        logging.exception(f"Could not get value: {type(data).__name__}.{name}")
                        continue
                    if self.isfunction(value):
                        continue
                    v = self.object_to_dict_recursive(value, depth+1)
                    if v is not None:
                        obj[name] = v
                
                obj["__classname__"] = type(data).__name__
                
                if len(obj.keys()) == 1:
                    return self.primitive_or_class(data)
               
                return obj
            except Exception:
                logging.exception(f"Crash while gettin values for: {type(data).__name__}")
                return self.primitive_or_class(data) # type(data).__name__


async def get_node_info(node_id, get_all, all_attr):
    max_depth = 2
    if all_attr:
        max_depth = int(all_attr)

    if current_caches is None:
        return (None,"We have not ran anything yet.")

    dynprompt = None
    for cache in current_caches.all:
        dynprompt = cache.dynprompt
        break

    found_display_ids = [node_id]
    for orig_node_id,display_id in dynprompt.ephemeral_display.items():
        if(node_id == display_id):
            found_display_ids.append(orig_node_id)

    outputs_by_display_id = {}
    for display_id in found_display_ids:
        outputs = []
        cached = await current_caches.outputs.get(display_id)
        if cached is None:
            continue
        for output in cached.outputs:
            if isinstance(output, list):
                # Conditioning is about 3 lists deep
                # image is one list deep
                tensor = None
                output0 = output
                while True:
                    if isinstance(output0, list) and len(output0)>0 and isinstance(output0[0], torch.Tensor):
                        tensor = output0[0]
                    if isinstance(output0, dict) and "samples" in output0:
                        tensor = output0["samples"]

                    if not isinstance(output0, list):
                        break
                    if(len(output0)==1):
                        output0 = output0[0]
                    else:
                        break

                json_friendly_output = None
                if tensor is not None:
                    if(
                        (
                            (len(tensor.shape)==4 and tensor.shape[3] == 3) or
                            len(tensor.shape)==3  # mask
                        ) and
                        not ((tensor < 0) | (tensor > 1)).any().item()
                    ):
                        # probably an image
                        images = []
                        if get_all:
                            for img_upto in range(0, tensor.shape[0]):
                                images.append( tensor2png(tensor[img_upto,]))
                        else:
                            images.append( tensor2png(tensor[0,]))
                            if(tensor.shape[0]>1):
                                images.append( tensor2png(tensor[-1,]))

                        json_friendly_output ={
                            "shape":tensor.shape,
                            "images":images,
                        }
                    else:
                        json_friendly_output = {
                            "__classname__": type(tensor).__name__,
                            "shape":list(tensor.shape)
                        }
                elif isinstance(output0, dict):
                    if "sample_rate" in output0 and "waveform" in output0:
                        # is audio
                        json_friendly_output = {
                            "wav":tensor2wav(output0),
                            "shape": output0["waveform"].shape,
                        }
                if json_friendly_output is None:
                    json_friendly_output = SerializeAttributes(all_attr, max_depth).object_to_dict_recursive0(output0)
                outputs.append(json_friendly_output)
            else:
                outputs.append(SerializeAttributes(all_attr, max_depth).object_to_dict_recursive0(output))
        outputs_by_display_id[display_id] = outputs

    if len(outputs) == 0:
        return (None,f"Could not find anything in cache: {found_display_ids}")

    return (outputs_by_display_id,None)

